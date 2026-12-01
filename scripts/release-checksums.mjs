import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checksum, validateVersion } from './generate-cask.mjs';

export function verifyChecksums(version, manifest, readChecksum) {
  validateVersion(version);
  const expected = new Set([`Fieldnotes_${version}_aarch64.dmg`, `Fieldnotes_${version}_x86_64.dmg`]);
  const lines = manifest.trim().split(/\r?\n/);
  if (lines.length !== expected.size) throw new Error('SHA256SUMS must contain exactly the two architecture DMGs.');
  for (const line of lines) {
    const match = line.match(/^([a-f0-9]{64}) [ *](Fieldnotes_[A-Za-z0-9_.-]+\.dmg)$/);
    if (!match || !expected.delete(match[2])) throw new Error('Unexpected, duplicate, or unsafe release checksum entry.');
    if (readChecksum(match[2]) !== match[1]) throw new Error(`Checksum mismatch for ${match[2]}.`);
  }
  if (expected.size) throw new Error('Release is missing a required architecture checksum.');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyChecksums(process.argv[2], readFileSync('SHA256SUMS', 'utf8'), checksum);
  console.log('Both published DMG checksums verified.');
}
