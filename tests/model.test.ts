import test from 'node:test';
import assert from 'node:assert/strict';
import { commonValue, coordinateChanges, validateTextMetadata, type Photo } from '../src/model.ts';

test('coordinates accept zero, both hemispheres, and geographic boundaries', () => {
  assert.deepEqual(coordinateChanges('0', '0'), { latitude: 0, longitude: 0 });
  assert.deepEqual(coordinateChanges('-12.5', '45.25'), { latitude: -12.5, longitude: 45.25 });
  assert.deepEqual(coordinateChanges('90', '-180'), { latitude: 90, longitude: -180 });
});

test('coordinates reject partial, empty, nonfinite, and out-of-range input', () => {
  for (const [lat, lon] of [['', '0'], [' ', ' '], ['3', ''], ['NaN', '1'], ['Infinity', '0'], ['91', '0'], ['0', '-181']]) {
    assert.throws(() => coordinateChanges(lat, lon));
  }
});

test('common metadata distinguishes uniform and mixed selections', () => {
  const photo = { path: '/photo.jpg', name: 'photo.jpg', size: 100, author: 'Max Mustermann', copyright: '© Max Mustermann', latitude: null, longitude: null, conflicts: [] } satisfies Photo;
  assert.equal(commonValue([], 'author'), '');
  assert.equal(commonValue([photo, { ...photo }], 'author'), 'Max Mustermann');
  assert.equal(commonValue([photo, { ...photo, author: 'Erika Musterfrau' }], 'author'), 'Mixed values');
});

test('metadata limits use UTF-8 bytes instead of character counts', () => {
  assert.doesNotThrow(() => validateTextMetadata({ author: 'é'.repeat(16), copyright: '©'.repeat(64) }));
  assert.throws(() => validateTextMetadata({ author: 'é'.repeat(17) }), /32 UTF-8 bytes/);
  assert.throws(() => validateTextMetadata({ copyright: '©'.repeat(65) }), /128 UTF-8 bytes/);
});

test('metadata distinguishes clearing a field from leaving it alone', () => {
  assert.doesNotThrow(() => validateTextMetadata({}));
  assert.doesNotThrow(() => validateTextMetadata({ author: '', copyright: '' }));
  assert.throws(() => validateTextMetadata({ author: 'Max Mustermann\nErika Musterfrau' }), /single line/);
  assert.throws(() => validateTextMetadata({ copyright: 'invalid\0text' }), /single line/);
});
