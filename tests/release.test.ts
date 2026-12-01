import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { checksum, generateCask, validateRepository, validateVersion } from '../scripts/generate-cask.mjs';
import { projectVersions, validateReleaseVersions } from '../scripts/release-validate.mjs';
import { verifyChecksums } from '../scripts/release-checksums.mjs';
import { renderInstallInstructions, updateInstallInstructions } from '../scripts/release-install-instructions.mjs';

const hashes = { arm64Sha256: createHash('sha256').update('arm asset').digest('hex'), intelSha256: createHash('sha256').update('Intel asset').digest('hex') };

test('cask pins architecture-specific release assets and real checksums', () => {
  const cask = generateCask({ repository: 'some-owner/fieldnotes', version: '1.2.3', ...hashes });
  assert.ok(cask.includes('version "1.2.3"'));
  assert.ok(cask.includes(hashes.arm64Sha256));
  assert.ok(cask.includes(hashes.intelSha256));
  assert.ok(cask.includes('arch arm: "aarch64", intel: "x86_64"'));
  assert.ok(cask.includes('/some-owner/fieldnotes/releases/download/v#{version}/Fieldnotes_#{version}_#{arch}.dmg'));
  assert.ok(!cask.includes('no_check'));
  assert.ok(!cask.includes('auto_updates'));
  assert.ok(cask.includes('depends_on macos: :monterey'));
  assert.ok(!cask.includes('depends_on macos: ">= 12.3"'));
  assert.ok(cask.includes('MacOS.version < MacOSVersion.new("12.3")'));
  const zap = cask.slice(cask.indexOf('zap trash:'));
  assert.ok(!/Pictures|jpg|jpeg|\.bak|\/Users\//i.test(zap));
});

test('release inputs reject prereleases, malformed repositories, injection, and missing checksums', () => {
  for (const version of ['v1.2.3', '01.2.3', '1.2', '1.2.3-beta.1', '1.2.3\n', '1.2.3\r\n', ' 1.2.3', '1.2.3 ', '1.2.3"\nsystem("bad")']) assert.throws(() => validateVersion(version));
  for (const repo of ['owner', '../fieldnotes', 'https://github.com/a/b', 'owner/repo/extra', 'owner/r"uby', 'owner/$(bad)', 'owner/repo\n', 'owner/repo\r\n', ' owner/repo', 'owner/repo ']) assert.throws(() => validateRepository(repo));
  assert.throws(() => generateCask({ repository: 'owner/repo', version: '1.0.0', arm64Sha256: 'no_check', intelSha256: hashes.intelSha256 }));
  assert.throws(() => generateCask({ repository: 'owner/repo', version: '1.0.0', arm64Sha256: hashes.arm64Sha256 }));
  assert.throws(() => generateCask({ repository: 'owner/repo', version: '1.0.0', arm64Sha256: `${hashes.arm64Sha256}\n`, intelSha256: hashes.intelSha256 }));
});

test('release tag must match every package version', () => {
  assert.equal(validateReleaseVersions('v1.2.3', { npm: '1.2.3', rust: '1.2.3' }), '1.2.3');
  assert.throws(() => validateReleaseVersions('v1.2.3', { npm: '1.2.2' }));
  assert.throws(() => validateReleaseVersions('1.2.3', { npm: '1.2.3' }));
  const versions = projectVersions(process.cwd());
  assert.equal(validateReleaseVersions(`v${versions['package.json']}`, versions), versions['package.json']);
});

test('cask CLI hashes actual files and produces valid Ruby', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fieldnotes-cask-'));
  try {
    const arm = join(dir, 'arm.dmg'); const intel = join(dir, 'intel.dmg'); const output = join(dir, 'fieldnotes.rb');
    writeFileSync(arm, 'actual ARM bytes'); writeFileSync(intel, 'actual Intel bytes');
    const result = spawnSync(process.execPath, ['scripts/generate-cask.mjs', '--repository', 'owner/fieldnotes', '--version', '0.1.0', '--arm64', arm, '--intel', intel, '--output', output], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const cask = readFileSync(output, 'utf8');
    assert.ok(cask.includes(checksum(arm))); assert.ok(cask.includes(checksum(intel)));
    const ruby = spawnSync('ruby', ['-c', output], { encoding: 'utf8' });
    if (!ruby.error) assert.equal(ruby.status, 0, ruby.stderr);
    writeFileSync(arm, ''); assert.throws(() => checksum(arm), /empty/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test('generated cask preflight rejects Monterey before 12.3 and accepts newer macOS', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fieldnotes-cask-macos-'));
  try {
    const file = join(dir, 'fieldnotes.rb');
    writeFileSync(file, generateCask({ repository: 'owner/fieldnotes', version: '1.2.3', ...hashes }));
    const harness = `
      require "rubygems/version"
      class MacOSVersion < Gem::Version; end
      module MacOS
        def self.version; MacOSVersion.new(ENV.fetch("TEST_MACOS")); end
      end
      class CaskHarness
        def cask(_name); yield; end
        def arch(**_options); "aarch64"; end
        def version(value = nil); @version = value if value; @version; end
        def livecheck; end
        def preflight(&block); @preflight = block; end
        def odie(message); raise message; end
        def method_missing(*_arguments, **_keywords); end
        def verify; instance_exec(&@preflight); end
      end
      harness = CaskHarness.new
      harness.instance_eval(File.read(ARGV.fetch(0)), ARGV.fetch(0))
      harness.verify
    `;
    for (const [version, accepted] of [['12.2', false], ['12.3', true], ['12.7.6', true], ['13.0', true]] as const) {
      const ruby = spawnSync('ruby', ['-e', harness, file], { encoding: 'utf8', env: { ...process.env, TEST_MACOS: version } });
      if (ruby.error) throw ruby.error;
      assert.equal(ruby.status === 0, accepted, `${version}: ${ruby.stderr}`);
      if (!accepted) assert.match(ruby.stderr, /requires macOS Monterey 12.3 or newer/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('published checksums must match exactly two expected safe release filenames', () => {
  const files = new Map([
    ['Fieldnotes_1.2.3_aarch64.dmg', hashes.arm64Sha256],
    ['Fieldnotes_1.2.3_x86_64.dmg', hashes.intelSha256],
  ]);
  const manifest = [...files].map(([name, hash]) => `${hash}  ${name}`).join('\n');
  verifyChecksums('1.2.3', manifest, name => files.get(name));
  assert.throws(() => verifyChecksums('1.2.3', manifest, () => '0'.repeat(64)), /mismatch/);
  assert.throws(() => verifyChecksums('1.2.3', manifest.replace('Fieldnotes_1.2.3_x86_64.dmg', '../outside'), name => files.get(name)));
  const first = manifest.split('\n')[0];
  assert.throws(() => verifyChecksums('1.2.3', `${first}\n${first}`, name => files.get(name)), /duplicate/);
  assert.throws(() => verifyChecksums('1.2.3', first, name => files.get(name)), /exactly/);
  assert.throws(() => verifyChecksums('1.2.4', manifest, name => files.get(name)));
});

test('publication renders actual repository install commands only inside the README marker', () => {
  const block = renderInstallInstructions('actual-owner/custom-repo');
  assert.ok(block.includes('brew tap actual-owner/fieldnotes https://github.com/actual-owner/custom-repo'));
  assert.ok(block.includes('brew install --cask actual-owner/fieldnotes/fieldnotes'));
  assert.ok(block.includes('brew update && brew upgrade --cask fieldnotes'));
  const input = 'Intro\n<!-- homebrew-install:start -->old<!-- homebrew-install:end -->\nRest';
  assert.equal(updateInstallInstructions(input, 'actual-owner/custom-repo'), `Intro\n${block}\nRest`);
  assert.throws(() => updateInstallInstructions('No marker', 'owner/repo'));
  assert.throws(() => updateInstallInstructions(`${input}\n${input}`, 'owner/repo'));
});
