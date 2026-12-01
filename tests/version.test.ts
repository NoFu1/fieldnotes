import test from 'node:test';
import assert from 'node:assert/strict';
import { versionFiles } from '../scripts/set-version.mjs';
const files = {
  'package.json': JSON.stringify({ name: 'fieldnotes', version: '0.1.0' }),
  'package-lock.json': JSON.stringify({ version: '0.1.0', packages: { '': { version: '0.1.0' }, 'node_modules/example': { version: '1.0.0' } } }),
  'src-tauri/tauri.conf.json': JSON.stringify({ version: '0.1.0' }),
  'src-tauri/Cargo.toml': '[package]\nname = "fieldnotes"\nversion = "0.1.0"\n\n[dependencies]\nexample = "1.0.0"\n',
  'src-tauri/Cargo.lock': '[[package]]\nname = "fieldnotes"\nversion = "0.1.0"\n\n[[package]]\nname = "example"\nversion = "1.0.0"\n',
};
test('one version bump updates all app manifests and lockfiles without changing dependencies', () => {
  const result = versionFiles(files, '0.2.0');
  assert.equal(JSON.parse(result['package.json']).version, '0.2.0');
  assert.equal(JSON.parse(result['package-lock.json']).packages[''].version, '0.2.0');
  assert.equal(JSON.parse(result['package-lock.json']).packages['node_modules/example'].version, '1.0.0');
  assert.equal(JSON.parse(result['src-tauri/tauri.conf.json']).version, '0.2.0');
  assert.match(result['src-tauri/Cargo.toml'], /version = "0.2.0"/);
  assert.match(result['src-tauri/Cargo.toml'], /example = "1.0.0"/);
  assert.match(result['src-tauri/Cargo.lock'], /name = "fieldnotes"\nversion = "0.2.0"/);
  assert.match(result['src-tauri/Cargo.lock'], /name = "example"\nversion = "1.0.0"/);
  assert.equal(JSON.parse(files['package.json']).version, '0.1.0');
});
test('invalid versions and missing app records fail before producing changes', () => {
  for (const version of ['v1.0.0', '1.0', '01.0.0', '1.0.0-beta', '1.0.0\n']) assert.throws(() => versionFiles(files, version));
  assert.throws(() => versionFiles({ ...files, 'src-tauri/Cargo.lock': '' }, '1.0.0'), /no Fieldnotes package/);
});
