import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { archiveSha256, downloadArchive, prepareFormula, sourceArchiveUrl, updateFormulaSource, validateArchiveVersions, validateRepository } from '../scripts/update-homebrew-formula.mjs';

const commit = 'a'.repeat(40), hash = 'b'.repeat(64);
const formula = `class Fieldnotes < Formula
  desc "Keep this build logic"
  # source-release:start
  url "https://github.com/NoFu1/fieldnotes/archive/${commit}.tar.gz"
  version "0.1.0"
  sha256 "${hash}"
  # source-release:end
  def install
    system "npm", "ci"
  end
end
`;
function sourceFixture(root: string, configVersion = '1.2.3') {
  const directory = join(root, `fieldnotes-${commit}`);
  const files = {
    'package.json': JSON.stringify({ name: 'fieldnotes', version: '1.2.3' }),
    'package-lock.json': JSON.stringify({ version: '1.2.3', packages: { '': { version: '1.2.3' } } }),
    'src-tauri/Cargo.toml': '[package]\nname = "fieldnotes"\nversion = "1.2.3"\n[dependencies]\n',
    'src-tauri/Cargo.lock': '[[package]]\nname = "fieldnotes"\nversion = "1.2.3"\n',
    'src-tauri/tauri.conf.json': JSON.stringify({ version: configVersion }),
  };
  for (const [name, content] of Object.entries(files)) { const file = join(directory, name); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, content); }
  const archive = join(root, 'source.tar.gz');
  const tar = spawnSync('tar', ['-czf', archive, '-C', root, `fieldnotes-${commit}`], { encoding: 'utf8' });
  assert.equal(tar.status, 0, tar.stderr);
  return { archive, directory };
}

test('source formula URLs pin a stable tag or immutable full commit', () => {
  assert.equal(sourceArchiveUrl({ version: '1.2.3' }), 'https://github.com/NoFu1/fieldnotes/archive/refs/tags/v1.2.3.tar.gz');
  assert.equal(sourceArchiveUrl({ version: '1.2.3', ref: commit }), `https://github.com/NoFu1/fieldnotes/archive/${commit}.tar.gz`);
  for (const ref of ['main', 'v1.2.3', 'abc123', `${commit}\n`, '../other', `${commit};bad`]) assert.throws(() => sourceArchiveUrl({ version: '1.2.3', ref }));
  for (const version of ['v1.2.3', '1.2.3\n', '01.2.3', '1.2.3-beta']) assert.throws(() => sourceArchiveUrl({ version }));
  for (const repository of ['NoFu1/fieldnotes\n', '../bad', 'owner/repo/extra', 'https://github.com/owner/repo', 'owner/r"uby']) assert.throws(() => validateRepository(repository));
});

test('updating marked source fields preserves formula build logic and is idempotent', () => {
  const source = { version: '1.2.3', url: sourceArchiveUrl({ version: '1.2.3' }), sha256: 'c'.repeat(64) };
  const updated = updateFormulaSource(formula, source);
  assert.ok(updated.includes('version "1.2.3"'));
  assert.ok(updated.includes(`sha256 "${source.sha256}"`));
  assert.equal(updated.slice(updated.indexOf('  # source-release:end')), formula.slice(formula.indexOf('  # source-release:end')));
  assert.equal(updateFormulaSource(updated, source), updated);
  assert.throws(() => updateFormulaSource(formula.replace('source-release:start', 'absent'), source));
  assert.throws(() => updateFormulaSource(`${formula}\n${formula}`, source));
  assert.throws(() => updateFormulaSource(formula.replace('  version "0.1.0"', '  system "unexpected"'), source));
  assert.throws(() => updateFormulaSource(formula, { ...source, sha256: 'no_check' }));
});

test('same-version source changes increment revision, upgrades reset it, and downgrades fail closed', () => {
  const source = { version: '0.1.0', url: sourceArchiveUrl({ version: '0.1.0', ref: commit }), sha256: hash };
  assert.equal(updateFormulaSource(formula, source), formula, 'identical source does not add a revision');
  const changed = updateFormulaSource(formula, { ...source, sha256: 'c'.repeat(64) });
  assert.ok(changed.includes('  revision 1\n'));
  assert.equal(updateFormulaSource(changed, { ...source, sha256: 'c'.repeat(64) }), changed, 'repeat update is idempotent');
  const changedAgain = updateFormulaSource(changed, { ...source, sha256: 'd'.repeat(64) });
  assert.ok(changedAgain.includes('  revision 2\n'));
  const upgraded = updateFormulaSource(changedAgain, { ...source, version: '0.2.0', url: sourceArchiveUrl({ version: '0.2.0' }) });
  assert.ok(!upgraded.includes('  revision '));
  assert.throws(() => updateFormulaSource(upgraded, source), /downgrade/);
  assert.throws(() => updateFormulaSource(formula, { ...source, url: sourceArchiveUrl({ version: '0.2.0' }) }), /tag must match/);
});

test('local source archive checks actual bytes and all five app manifests without needing a tag', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fieldnotes-source-test-'));
  try {
    const { archive } = sourceFixture(dir);
    const file = join(dir, 'fieldnotes.rb'); writeFileSync(file, formula);
    const prepared = await prepareFormula({ version: '1.2.3', ref: commit, archive, formula: file });
    assert.equal(prepared.sha256, createHash('sha256').update(readFileSync(archive)).digest('hex'));
    assert.ok(prepared.content.includes(`/archive/${commit}.tar.gz`));
    assert.equal(readFileSync(file, 'utf8'), formula, 'preparing is read-only until caller explicitly writes output');
    assert.equal(validateArchiveVersions(archive, '1.2.3'), '1.2.3');
    await assert.rejects(archiveSha256(archive, 1), /limit/);
    sourceFixture(dir, '1.2.4');
    await assert.rejects(prepareFormula({ version: '1.2.3', archive, formula: file }), /tauri.conf.json has version 1.2.4/);
    assert.equal(readFileSync(file, 'utf8'), formula);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('source archive paths fail closed without extracting arbitrary archive files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fieldnotes-unsafe-source-'));
  try {
    const { archive, directory } = sourceFixture(dir);
    writeFileSync(join(dir, 'outside.txt'), 'do not read');
    const tar = spawnSync('tar', ['-czf', archive, '-C', dir, directory.split('/').at(-1)!, 'outside.txt']);
    assert.equal(tar.status, 0);
    assert.throws(() => validateArchiveVersions(archive, '1.2.3'), /unsafe or unexpected paths/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('source download follows only HTTPS GitHub redirects and bounds streamed bytes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fieldnotes-download-test-'));
  try {
    const url = sourceArchiveUrl({ version: '1.2.3' });
    const calls: string[] = [];
    const output = join(dir, 'source.tar.gz');
    await downloadArchive(url, output, { fetchImpl: async (input: string) => {
      calls.push(input);
      return calls.length === 1 ? new Response(null, { status: 302, headers: { location: 'https://codeload.github.com/NoFu1/fieldnotes/tar.gz/refs/tags/v1.2.3' } }) : new Response('archive bytes');
    } });
    assert.equal(calls.length, 2); assert.equal(readFileSync(output, 'utf8'), 'archive bytes');
    await assert.rejects(downloadArchive(url, join(dir, 'large.tar.gz'), { maxBytes: 3, fetchImpl: async () => new Response('larger') }), /size limit/);
    assert.throws(() => readFileSync(join(dir, 'large.tar.gz')));
    await assert.rejects(downloadArchive(url, join(dir, 'bad.tar.gz'), { fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'http://evil.example/archive' } }) }), /HTTPS GitHub/);
    await assert.rejects(downloadArchive(url, join(dir, '404.tar.gz'), { fetchImpl: async () => new Response('missing', { status: 404 }) }), /HTTP 404/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('updater CLI only writes formula after source validation and supports dry run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fieldnotes-updater-cli-'));
  try {
    const { archive } = sourceFixture(dir); const file = join(dir, 'template.rb'), output = join(dir, 'result.rb'); writeFileSync(file, formula);
    const args = ['scripts/update-homebrew-formula.mjs', '--version', '1.2.3', '--ref', commit, '--archive', archive, '--formula', file];
    const dry = spawnSync(process.execPath, [...args, '--dry-run'], { encoding: 'utf8' });
    assert.equal(dry.status, 0, dry.stderr); assert.ok(dry.stdout.includes('version "1.2.3"')); assert.equal(readFileSync(file, 'utf8'), formula);
    const write = spawnSync(process.execPath, [...args, '--output', output], { encoding: 'utf8' });
    assert.equal(write.status, 0, write.stderr); assert.equal(readFileSync(output, 'utf8'), dry.stdout);
    sourceFixture(dir, '2.0.0');
    const invalid = spawnSync(process.execPath, [...args, '--output', output], { encoding: 'utf8' });
    assert.notEqual(invalid.status, 0); assert.equal(readFileSync(output, 'utf8'), dry.stdout);
    const ruby = spawnSync('ruby', ['-c', output], { encoding: 'utf8' });
    assert.equal(ruby.status, 0, ruby.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
