import assert from 'node:assert/strict';
import test from 'node:test';
import { projectVersions, validateReleaseVersions, validateVersion } from '../scripts/release-validate.mjs';

test('source releases accept stable versions and reject malformed or prerelease versions', () => {
  assert.equal(validateVersion('0.1.0'), '0.1.0');
  for (const version of ['v1.2.3', '01.2.3', '1.2', '1.2.3-beta.1', '1.2.3\n', ' 1.2.3', '1.2.3"\nsystem("bad")']) assert.throws(() => validateVersion(version));
});

test('source release tags must match every package version', () => {
  assert.equal(validateReleaseVersions('v1.2.3', { npm: '1.2.3', rust: '1.2.3' }), '1.2.3');
  assert.throws(() => validateReleaseVersions('v1.2.3', { npm: '1.2.2' }));
  assert.throws(() => validateReleaseVersions('1.2.3', { npm: '1.2.3' }));
  const versions = projectVersions(process.cwd());
  assert.equal(validateReleaseVersions(`v${versions['package.json']}`, versions), versions['package.json']);
});
