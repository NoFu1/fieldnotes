import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCurrentLocation, formatLocationAccuracy } from '../src/location.ts';

test('current location accepts zero coordinates and reports accuracy', () => {
  assert.deepEqual(parseCurrentLocation({ latitude: 0, longitude: 0, accuracy: 15 }), { latitude: 0, longitude: 0, accuracy: 15 });
  assert.deepEqual(parseCurrentLocation({ latitude: -12.5, longitude: 45.25, accuracy: 1200 }), { latitude: -12.5, longitude: 45.25, accuracy: 1200 });
});

test('current location rejects invalid positions and unknown accuracy', () => {
  for (const value of [null, {}, { latitude: 91, longitude: 0, accuracy: 5 }, { latitude: 0, longitude: -181, accuracy: 5 }, { latitude: 0, longitude: 0, accuracy: -1 }, { latitude: NaN, longitude: 0, accuracy: 5 }, { latitude: 0, longitude: 0, accuracy: Infinity }, { latitude: '46', longitude: 7, accuracy: 5 }]) {
    assert.throws(() => parseCurrentLocation(value), /valid location/);
  }
});

test('accuracy is readable without implying centimeter-level precision', () => {
  assert.equal(formatLocationAccuracy(12.6), '±13 m');
  assert.equal(formatLocationAccuracy(1500), '±1.5 km');
  assert.equal(formatLocationAccuracy(0.5), '±1 m');
});
