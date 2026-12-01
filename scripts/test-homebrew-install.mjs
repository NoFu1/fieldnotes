#!/usr/bin/env node
// Actual install/upgrade regression test for a supported macOS/Homebrew toolchain.
// Main-repository files/index/commits/tags and real app data are never changed.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, promises as fs, readFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { versionFiles } from './set-version.mjs';

if (process.argv.includes('--help')) {
  console.log(`Usage: node scripts/test-homebrew-install.mjs

Runs real brew install -> brew test -> brew upgrade -> brew test from two local
source snapshots (0.1.0 and 0.1.1), without creating main-repository commits/tags.
Requires supported Xcode/Command Line Tools and Homebrew. Normal dependency
resolution may install or upgrade node/rust/exiftool and their dependencies;
these shared dependencies are kept. No toolchain/sandbox checks are bypassed.
Refuses any existing Fieldnotes installation or launcher. Only its unique local
test tap and owned Fieldnotes kegs are removed afterward. Logs, local archives,
and synthetic data fixtures remain in the printed temporary directory.
Never opens the app, requests location, or edits real photos/preferences.`);
  process.exit(0);
}
if (process.argv.length !== 2) throw new Error('Unknown argument; use --help.');
if (process.platform !== 'darwin') throw new Error('This regression test requires macOS.');

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const work = await fs.mkdtemp(join(tmpdir(), 'fieldnotes-homebrew-'));
const logPath = join(work, 'test.log');
const log = createWriteStream(logPath, { flags: 'a' });
const tap = `fieldnotes-test/source-${Date.now()}-${randomBytes(3).toString('hex')}`;
const repository = join(work, 'tap');
const remote = pathToFileURL(repository).href;
const fullName = `${tap}/fieldnotes`;
const environment = {
  ...process.env,
  HOMEBREW_NO_AUTO_UPDATE: '1',
  HOMEBREW_NO_INSTALL_CLEANUP: '1',
  HOMEBREW_NO_AUTOREMOVE: '1',
};
let child, interrupted = false, tapped = false, rack, failure, ownedSettings, createdSettingsDirectory = false;
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
function interrupt() {
  if (interrupted) process.exit(130);
  interrupted = true;
  child?.kill('SIGINT');
}
async function run(command, args, { cwd = project, capture = false, allowFailure = false, cleanup = false, env = environment } = {}) {
  if (interrupted && !cleanup) throw new Error('Interrupted; cleaning up owned test artifacts.');
  const label = `${command} ${args.map(value => JSON.stringify(value)).join(' ')}`;
  log.write(`\n$ ${label}\n`);
  if (!capture) console.log(`$ ${label}`);
  return await new Promise((resolveRun, reject) => {
    let stdout = '', stderr = '';
    child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const current = child;
    current.stdout.on('data', data => { stdout += data; log.write(data); if (!capture) process.stdout.write(data); });
    current.stderr.on('data', data => { stderr += data; log.write(data); if (!capture) process.stderr.write(data); });
    current.on('error', reject);
    current.on('close', code => {
      if (child === current) child = undefined;
      if (code !== 0 && !allowFailure) reject(new Error(`${label} failed (${code}). See ${logPath}\n${stderr.trim()}`));
      else resolveRun({ stdout: stdout.trim(), rawStdout: stdout, stderr: stderr.trim(), code });
    });
  });
}
function check(condition, message) { if (!condition) throw new Error(message); }
async function snapshot(version, paths) {
  const parent = join(work, `snapshot-${version}`);
  const source = join(parent, `fieldnotes-${version}`);
  await fs.mkdir(source, { recursive: true });
  for (const name of paths) {
    const from = resolve(project, name), to = resolve(source, name);
    check(from.startsWith(project + sep) && to.startsWith(source + sep), `Unsafe source path: ${name}`);
    let stat;
    try { stat = await fs.lstat(from); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (stat.isDirectory()) continue;
    await fs.mkdir(dirname(to), { recursive: true });
    if (stat.isSymbolicLink()) {
      const target = await fs.readlink(from);
      check(resolve(dirname(from), target).startsWith(project + sep), `Source symlink escapes project: ${name}`);
      await fs.symlink(target, to);
    } else {
      await fs.copyFile(from, to);
      await fs.chmod(to, stat.mode & 0o777);
    }
  }
  const names = ['package.json', 'package-lock.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/tauri.conf.json'];
  const originals = Object.fromEntries(await Promise.all(names.map(async name => [name, await fs.readFile(join(source, name), 'utf8')])));
  for (const [name, content] of Object.entries(versionFiles(originals, version))) await fs.writeFile(join(source, name), content);
  const archive = join(work, `fieldnotes-${version}.tar.gz`);
  await run('/usr/bin/tar', ['-czf', archive, '-C', parent, `fieldnotes-${version}`], { env: { ...environment, COPYFILE_DISABLE: '1' } });
  return { archive, hash: createHash('sha256').update(await fs.readFile(archive)).digest('hex') };
}
async function updateRecipe(template, version, artifact) {
  const marker = /  # source-release:start\n[\s\S]*?  # source-release:end/g;
  check([...template.matchAll(marker)].length === 1, 'Formula needs exactly one source marker block.');
  const source = `  # source-release:start\n  url "${pathToFileURL(artifact.archive).href}"\n  version "${version}"\n  sha256 "${artifact.hash}"\n  # source-release:end`;
  await fs.writeFile(join(repository, 'Formula/fieldnotes.rb'), template.replace(marker, () => source));
  await run('git', ['add', 'Formula/fieldnotes.rb'], { cwd: repository });
  await run('git', ['-c', 'commit.gpgsign=false', 'commit', '-m', `Local regression fixture ${version}`], { cwd: repository });
}
async function verifyInstalled(version, expectedPath) {
  const prefix = (await run('brew', ['--prefix', fullName], { capture: true })).stdout;
  const launcher = join(prefix, 'bin/fieldnotes');
  check((await run(launcher, ['--version'], { capture: true })).stdout === `Fieldnotes ${version}`, 'Launcher version mismatch.');
  const app = (await run(launcher, ['--app-path'], { capture: true })).stdout;
  check(app === join(prefix, 'libexec/Fieldnotes.app'), 'Launcher must reference the stable opt app path.');
  if (expectedPath) check(app === expectedPath, 'App path changed across upgrade.');
  const plist = join(app, 'Contents/Info.plist');
  check((await run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', plist], { capture: true })).stdout === version, 'Built app version mismatch.');
  check((await run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist], { capture: true })).stdout === 'com.fieldnotes.desktop', 'App identity changed.');
  const host = (await run('/usr/bin/uname', ['-m'], { capture: true })).stdout;
  const arch = (await run('/usr/bin/lipo', ['-archs', join(app, 'Contents/MacOS/Fieldnotes')], { capture: true })).stdout;
  check(arch === host, `Expected native architecture ${host}; got ${arch}.`);
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const signature = await run('/usr/bin/codesign', ['--display', '--verbose=4', app], { capture: true });
  check(/Signature=adhoc/.test(signature.stderr + signature.stdout), 'Expected certificate-free ad-hoc signing.');
  const engine = join(app, 'Contents/Resources/exiftool/exiftool');
  check(/^\d+\.\d+$/.test((await run(engine, ['-config', '', '-ver'], { capture: true })).stdout), 'Bundled ExifTool failed.');
  return app;
}

console.log(`Real Homebrew regression test. Logs and fixtures: ${work}`);
console.log('Normal Homebrew dependency resolution may install/upgrade build dependencies; those shared tools are kept.');
try {
  const installedFormulae = (await run('brew', ['list', '--formula', '--versions'], { capture: true })).stdout;
  const installedCasks = (await run('brew', ['list', '--cask', '--versions'], { capture: true })).stdout;
  check(![installedFormulae, installedCasks].some(text => text.split('\n').some(line => /^(?:\S+\/)?fieldnotes(?:\s|$)/.test(line))), 'Fieldnotes is already installed; refusing to replace it.');
  const existingLauncher = await run('/bin/sh', ['-c', 'command -v fieldnotes'], { capture: true, allowFailure: true });
  check(existingLauncher.code !== 0, `A Fieldnotes launcher already exists: ${existingLauncher.stdout}`);
  rack = join((await run('brew', ['--cellar'], { capture: true })).stdout, 'fieldnotes');
  check(!existsSync(rack) || (await fs.readdir(rack)).length === 0, `Existing Fieldnotes Cellar data at ${rack}; refusing to touch it.`);
  const paths = (await run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { capture: true })).rawStdout.split('\0').filter(Boolean);
  const archives = [];
  for (const version of ['0.1.0', '0.1.1']) archives.push(await snapshot(version, [...new Set(paths)]));
  const template = await fs.readFile(join(project, 'Formula/fieldnotes.rb'), 'utf8');
  await fs.mkdir(join(repository, 'Formula'), { recursive: true });
  await run('git', ['init', '-b', 'main'], { cwd: repository });
  await run('git', ['config', 'user.name', 'Fieldnotes Local Test'], { cwd: repository });
  await run('git', ['config', 'user.email', 'local-test@localhost'], { cwd: repository });
  await updateRecipe(template, '0.1.0', archives[0]);
  await run('brew', ['tap', tap, remote]); tapped = true;
  const fixtures = new Map([
    ['Library/Application Support/com.fieldnotes.desktop/settings.json', Buffer.from('{"author":"Synthetic regression fixture"}\n')],
    ['Pictures/synthetic.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xd9])],
    ['Pictures/synthetic.jpg.fieldnotes-test.bak', Buffer.from('Synthetic backup; must remain unchanged\n')],
  ]);
  const settingsDirectory = join(homedir(), 'Library/Application Support/com.fieldnotes.desktop');
  createdSettingsDirectory = !existsSync(settingsDirectory);
  await fs.mkdir(settingsDirectory, { recursive: true });
  const settingsFile = join(settingsDirectory, `.homebrew-upgrade-test-${randomBytes(8).toString('hex')}.json`);
  const settingsBytes = Buffer.from('{"fixture":"Fieldnotes Homebrew upgrade test","createBackup":false}\n');
  await fs.writeFile(settingsFile, settingsBytes, { flag: 'wx', mode: 0o600 });
  ownedSettings = settingsFile;
  const fixtureRoot = join(work, 'synthetic-user-data');
  for (const [name, bytes] of fixtures) { await fs.mkdir(dirname(join(fixtureRoot, name)), { recursive: true }); await fs.writeFile(join(fixtureRoot, name), bytes); }
  const verifyFixtures = async () => { for (const [name, bytes] of fixtures) check(bytes.equals(await fs.readFile(join(fixtureRoot, name))), `Synthetic user data changed: ${name}`); check(settingsBytes.equals(await fs.readFile(settingsFile)), 'Owned sentinel in real app settings directory changed.'); };
  await run('brew', ['install', '--formula', '--build-from-source', fullName]);
  await run('brew', ['test', fullName]);
  const firstApp = await verifyInstalled('0.1.0'); await verifyFixtures();
  await updateRecipe(template, '0.1.1', archives[1]);
  const tapPath = (await run('brew', ['--repository', tap], { capture: true })).stdout;
  await run('git', ['pull', '--ff-only'], { cwd: tapPath });
  await run('brew', ['upgrade', '--formula', '--build-from-source', fullName]);
  await run('brew', ['test', fullName]);
  await verifyInstalled('0.1.1', firstApp); await verifyFixtures();
  console.log('PASS: actual source install and upgrade, native app, stable identity/path, ad-hoc signature, bundled ExifTool, and unchanged synthetic data. No GUI/location requests.');
} catch (error) {
  failure = error; console.error(error.message);
} finally {
  // Never remove a keg unless every existing version's receipt names our exact
  // unique tap. Refuse cleanup if another installation appeared concurrently.
  try {
    if (tapped && rack && existsSync(rack) && (await fs.readdir(rack)).length) {
      for (const version of await fs.readdir(rack)) {
        const receipt = JSON.parse(await fs.readFile(join(rack, version, 'INSTALL_RECEIPT.json'), 'utf8'));
        check(receipt.source?.tap === tap, `Cleanup refused: ${rack}/${version} is not owned by ${tap}.`);
      }
      await run('brew', ['uninstall', '--formula', '--force', fullName], { cleanup: true });
    }
    if (tapped) {
      const tapPath = (await run('brew', ['--repository', tap], { capture: true, cleanup: true })).stdout;
      const origin = (await run('git', ['remote', 'get-url', 'origin'], { cwd: tapPath, capture: true, cleanup: true })).stdout;
      check(origin === remote, 'Cleanup refused: test tap remote changed.');
      await run('brew', ['untap', tap], { cleanup: true });
    }
  } catch (error) { failure ||= error; console.error(`Cleanup incomplete: ${error.message}`); }
  if (ownedSettings) {
    try {
      await fs.unlink(ownedSettings);
      if (createdSettingsDirectory) await fs.rmdir(dirname(ownedSettings)).catch(() => {});
    } catch (error) { failure ||= error; console.error(`Owned settings-fixture cleanup incomplete: ${error.message}`); }
  }
  console.log(`Logs, source archives, temporary tap source, and synthetic fixtures retained at ${work}`);
  await new Promise(resolveLog => log.end(resolveLog));
}
if (failure || interrupted) process.exitCode = interrupted ? 130 : 1;
