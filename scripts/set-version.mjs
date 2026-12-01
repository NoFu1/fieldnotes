import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export function versionFiles(files, version) {
  if (typeof version !== 'string' || version.trim() !== version || !stableVersion.test(version)) throw new Error('Use a stable version such as 0.2.0, without a v prefix.');
  const manifest = JSON.parse(files['package.json']);
  const lock = JSON.parse(files['package-lock.json']);
  const config = JSON.parse(files['src-tauri/tauri.conf.json']);
  if (!lock.packages?.['']) throw new Error('package-lock.json has no root package.');
  manifest.version = version;
  lock.version = version;
  lock.packages[''].version = version;
  config.version = version;
  // Match only the root package section, keeping dependency versions intact.
  const cargo = files['src-tauri/Cargo.toml'];
  const section = cargo.match(/\[package\]([\s\S]*?)(?=\n\[|$)/);
  if (!section || !/^version\s*=\s*"[^"]+"/m.test(section[1])) throw new Error('Cargo package version was not found.');
  const updatedSection = section[0].replace(/^(version\s*=\s*")[^"]+(".*)$/m, (_match, before, after) => before + version + after);
  const cargoLock = files['src-tauri/Cargo.lock'];
  const lockPattern = /(\[\[package\]\]\nname = "fieldnotes"\nversion = ")[^"]+("\n)/;
  if (!lockPattern.test(cargoLock)) throw new Error('Cargo.lock has no Fieldnotes package.');
  return {
    'package.json': JSON.stringify(manifest, null, 2) + '\n',
    'package-lock.json': JSON.stringify(lock, null, 2) + '\n',
    'src-tauri/tauri.conf.json': JSON.stringify(config, null, 2) + '\n',
    'src-tauri/Cargo.toml': cargo.replace(section[0], updatedSection),
    'src-tauri/Cargo.lock': cargoLock.replace(lockPattern, (_match, before, after) => before + version + after),
  };
}

function main() {
  if (process.argv.length !== 3) throw new Error('Usage: npm run version:set -- 0.2.0');
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const names = ['package.json', 'package-lock.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock'];
  const files = Object.fromEntries(names.map(name => [name, readFileSync(join(root, name), 'utf8')]));
  const updated = versionFiles(files, process.argv[2]);
  for (const [name, content] of Object.entries(updated)) writeFileSync(join(root, name), content);
  console.log(`Set Fieldnotes version to ${process.argv[2]}. Review and commit the changes before tagging.`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
