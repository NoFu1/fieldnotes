import { createHash } from 'node:crypto';
import { createReadStream, closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { projectVersions, validateReleaseVersions, validateVersion } from './release-validate.mjs';

export const DEFAULT_REPOSITORY = 'NoFu1/fieldnotes';
export const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;
const MANIFESTS = ['package.json', 'package-lock.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/tauri.conf.json'];
export function validateRepository(repository) {
  if (typeof repository !== 'string' || repository !== repository.trim() || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repository)) throw new Error('Repository must be a GitHub OWNER/REPOSITORY name.');
  return repository;
}
export function sourceArchiveUrl({ repository = DEFAULT_REPOSITORY, version, ref }) {
  validateRepository(repository); validateVersion(version);
  if (ref !== undefined && (typeof ref !== 'string' || ref.length !== 40 || !/^[a-f0-9]{40}$/i.test(ref))) throw new Error('Bootstrap ref must be an immutable full 40-character Git commit SHA.');
  return `https://github.com/${repository}/archive/${ref === undefined ? `refs/tags/v${version}` : ref.toLowerCase()}.tar.gz`;
}
export async function archiveSha256(file, maxBytes = MAX_ARCHIVE_BYTES) {
  const hash = createHash('sha256'); let count = 0;
  for await (const chunk of createReadStream(file)) {
    count += chunk.length;
    if (count > maxBytes) throw new Error(`Source archive exceeds the ${maxBytes}-byte limit.`);
    hash.update(chunk);
  }
  if (count === 0) throw new Error('Source archive is empty.');
  return hash.digest('hex');
}
export async function downloadArchive(url, output, { fetchImpl = fetch, maxBytes = MAX_ARCHIVE_BYTES } = {}) {
  let current = url, response;
  for (let redirects = 0; redirects <= 5; redirects++) {
    const parsed = new URL(current);
    if (parsed.protocol !== 'https:' || !['github.com', 'codeload.github.com'].includes(parsed.hostname) || parsed.username || parsed.password || parsed.port) throw new Error('Archive downloads must stay on HTTPS GitHub archive hosts.');
    response = await fetchImpl(parsed.href, { redirect: 'manual', signal: AbortSignal.timeout(300000), headers: { 'User-Agent': 'Fieldnotes-source-formula-updater/1.0', Accept: 'application/octet-stream' } });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const next = response.headers.get('location');
    await response.body?.cancel();
    if (!next || redirects === 5) throw new Error('Archive redirect limit exceeded or redirect missing.');
    current = new URL(next, parsed).href;
  }
  if (!response?.ok || !response.body) throw new Error(`Source archive download failed (HTTP ${response?.status ?? 'unknown'}).`);
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) { await response.body.cancel(); throw new Error('Source archive exceeds the download size limit.'); }
  const descriptor = openSync(output, 'wx'); let count = 0;
  try {
    for await (const chunk of response.body) {
      count += chunk.length;
      if (count > maxBytes) throw new Error('Source archive exceeds the download size limit.');
      let offset = 0;
      while (offset < chunk.length) offset += writeSync(descriptor, chunk, offset, chunk.length - offset);
    }
    if (!count) throw new Error('Source archive download is empty.');
  } catch (error) { rmSync(output, { force: true }); throw error; }
  finally { closeSync(descriptor); }
}
function tar(args, maxBuffer = 8 * 1024 * 1024) {
  const result = spawnSync('tar', args, { encoding: 'utf8', maxBuffer });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Could not inspect source archive: ${result.stderr.trim()}`);
  return result.stdout;
}
export function validateArchiveVersions(archive, version) {
  validateVersion(version);
  const members = tar(['-tzf', archive]).split('\n').filter(Boolean);
  const first = members[0]?.split('/')[0];
  if (!first || first === '.' || first === '..') throw new Error('Source archive must contain one named project directory.');
  for (const member of members) {
    if (!member.startsWith(`${first}/`) || member.includes('\\') || member.split('/').some(part => part === '.' || part === '..')) throw new Error('Source archive contains unsafe or unexpected paths.');
  }
  const temporary = mkdtempSync(join(tmpdir(), 'fieldnotes-source-manifests-'));
  try {
    for (const name of MANIFESTS) {
      const member = `${first}/${name}`;
      if (members.filter(entry => entry === member).length !== 1) throw new Error(`Source archive must contain exactly one ${name}.`);
      // Only fixed manifest bytes are read. No archive path is ever extracted to disk.
      const content = tar(['-xOzf', archive, member]);
      const output = join(temporary, name); mkdirSync(dirname(output), { recursive: true }); writeFileSync(output, content);
    }
    return validateReleaseVersions(`v${version}`, projectVersions(temporary));
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}
export function updateFormulaSource(formula, { version, url, sha256 }) {
  validateVersion(version);
  if (typeof sha256 !== 'string' || sha256.length !== 64 || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Formula requires the actual SHA256 of the source archive.');
  // The caller constructs this URL from validated repository/version/ref values.
  if (typeof url !== 'string' || url !== url.trim() || !/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/archive\/(?:refs\/tags\/v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)|[a-f0-9]{40})\.tar\.gz$/.test(url)) throw new Error('Formula URL must pin a validated GitHub tag archive or full commit.');
  if (url.includes('/refs/tags/') && !url.endsWith(`/refs/tags/v${version}.tar.gz`)) throw new Error('Formula source tag must match the app version.');
  const start = '  # source-release:start\n', end = '  # source-release:end';
  const at = formula.indexOf(start), until = formula.indexOf(end);
  if (at < 0 || until < at || formula.indexOf(start, at + start.length) >= 0 || formula.indexOf(end, until + end.length) >= 0) throw new Error('Formula must have exactly one source-release marker pair.');
  const current = formula.slice(at + start.length, until);
  const fields = current.match(/^  url "([^"\r\n]+)"\n  version "([^"\r\n]+)"\n  sha256 "([^"\r\n]+)"\n(?:  revision (0|[1-9]\d*)\n)?$/);
  if (!fields) throw new Error('Unexpected source-release block; refusing to overwrite formula logic.');
  const [, previousUrl, previousVersion, previousHash, previousRevision] = fields;
  validateVersion(previousVersion);
  const oldParts = previousVersion.split('.').map(BigInt), newParts = version.split('.').map(BigInt);
  let comparison = 0;
  for (let index = 0; index < 3; index++) {
    if (newParts[index] !== oldParts[index]) { comparison = newParts[index] > oldParts[index] ? 1 : -1; break; }
  }
  if (comparison < 0) throw new Error(`Refusing to downgrade the source formula from ${previousVersion} to ${version}.`);
  let revision = '';
  if (comparison === 0) {
    const changed = url !== previousUrl || sha256 !== previousHash;
    const next = BigInt(previousRevision || '0') + (changed ? 1n : 0n);
    if (next > 0n || previousRevision !== undefined) revision = `  revision ${next}\n`;
  }
  return formula.slice(0, at + start.length) + `  url "${url}"\n  version "${version}"\n  sha256 "${sha256}"\n${revision}` + formula.slice(until);
}
export async function prepareFormula({ version, repository = DEFAULT_REPOSITORY, ref, archive, formula = 'Formula/fieldnotes.rb', fetchImpl }) {
  const url = sourceArchiveUrl({ version, repository, ref });
  const temporary = mkdtempSync(join(tmpdir(), 'fieldnotes-source-archive-'));
  try {
    const source = archive ? resolve(archive) : join(temporary, 'source.tar.gz');
    if (!archive) await downloadArchive(url, source, { fetchImpl });
    const sha256 = await archiveSha256(source);
    validateArchiveVersions(source, version);
    const content = updateFormulaSource(readFileSync(formula, 'utf8'), { version, url, sha256 });
    return { content, url, sha256 };
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}
async function main() {
  const options = {}; const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index++) {
    const key = args[index]?.replace(/^--/, '');
    if (key === 'dry-run' && options[key] === undefined) { options[key] = true; continue; }
    if (!args[index]?.startsWith('--') || !['version', 'repository', 'ref', 'archive', 'formula', 'output'].includes(key) || options[key] !== undefined || !args[index + 1] || args[index + 1].startsWith('--')) throw new Error('Usage: node scripts/update-homebrew-formula.mjs --version X.Y.Z [--repository OWNER/REPO] [--ref FULL_COMMIT] [--archive LOCAL_TAR_GZ] [--formula Formula/fieldnotes.rb] (--output FILE | --dry-run)');
    options[key] = args[++index];
  }
  if (!options.version || (!options.output && !options['dry-run']) || (options.output && options['dry-run'])) throw new Error('Provide --version and exactly one of --output or --dry-run.');
  const result = await prepareFormula(options);
  if (options['dry-run']) process.stdout.write(result.content);
  else { mkdirSync(dirname(resolve(options.output)), { recursive: true }); writeFileSync(options.output, result.content); console.log(`Prepared ${options.output}: ${result.url}\nSHA256 ${result.sha256}`); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
