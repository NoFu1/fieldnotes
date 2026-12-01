import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export function validateVersion(version) {
  if (typeof version !== 'string' || version.trim() !== version || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Version must be a stable version such as 0.1.0, without a v prefix.');
  }
  return version;
}

export function validateReleaseVersions(tag, versions) {
  if (typeof tag !== 'string' || !tag.startsWith('v')) throw new Error('Release tag must have the form vX.Y.Z.');
  const expected = validateVersion(tag.slice(1));
  for (const [name, actual] of Object.entries(versions)) {
    if (actual !== expected) throw new Error(`${name} has version ${actual}; release tag requires ${expected}. Update every version before tagging.`);
  }
  return expected;
}
export function projectVersions(root) {
  const json = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
  const manifest = readFileSync(join(root, 'src-tauri/Cargo.toml'), 'utf8');
  const packageSection = manifest.match(/^\[package\]([\s\S]*?)(?=^\[|$(?![\s\S]))/m)?.[1];
  const rustVersion = packageSection?.match(/^version\s*=\s*"([^"]+)"\s*$/m)?.[1];
  if (!rustVersion) throw new Error('Could not read Cargo package version.');
  const cargoLock = readFileSync(join(root, 'src-tauri/Cargo.lock'), 'utf8');
  const lockedPackage = cargoLock.split('[[package]]').find(section => /^name = "fieldnotes"$/m.test(section));
  const lockedRustVersion = lockedPackage?.match(/^version = "([^"]+)"$/m)?.[1];
  if (!lockedRustVersion) throw new Error('Could not read Fieldnotes Cargo.lock version.');
  const lock = json('package-lock.json');
  return {
    'package.json': json('package.json').version,
    'package-lock.json': lock.version,
    'package-lock.json root': lock.packages?.['']?.version,
    'Cargo.toml': rustVersion,
    'Cargo.lock': lockedRustVersion,
    'tauri.conf.json': json('src-tauri/tauri.conf.json').version,
  };
}
function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const version = validateReleaseVersions(process.argv[2], projectVersions(root));
  console.log(`Validated release v${version}`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
