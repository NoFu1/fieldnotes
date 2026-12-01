import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAddressResults, searchAddresses } from '../src/geocoding.ts';

const feature = { type: 'Feature', geometry: { type: 'Point', coordinates: [12.34, 56.78] }, properties: { name: 'Musterplatz', city: 'Musterstadt', country: 'Exampleland' } };

test('address matches preserve longitude/latitude order and readable labels', () => {
  const [match] = parseAddressResults({ features: [feature] });
  assert.equal(match.latitude, 56.78);
  assert.equal(match.longitude, 12.34);
  assert.equal(match.label, 'Musterplatz, Musterstadt, Exampleland');
});

test('address results discard invalid coordinates and duplicate matches', () => {
  assert.deepEqual(parseAddressResults({ features: [null, {}, { ...feature, geometry: { type: 'Point', coordinates: [10, 100] } }, { ...feature, geometry: { type: 'Point', coordinates: ['7', '46'] } }, feature, feature] }), parseAddressResults({ features: [feature] }));
  assert.throws(() => parseAddressResults({ error: 'bad response' }), /invalid response/);
  assert.deepEqual(parseAddressResults({ features: [] }), []);
});

test('street addresses include house number and postal locality', () => {
  const [match] = parseAddressResults({ features: [{ ...feature, properties: { street: 'Musterstraße', housenumber: '12', postcode: '12345', city: 'Musterstadt' } }] });
  assert.equal(match.label, 'Musterstraße 12, 12345 Musterstadt');
});

test('manual search encodes the query, omits credentials, and caches repeat lookups', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    calls++;
    assert.equal(url.hostname, 'photon.komoot.io');
    assert.equal(url.searchParams.get('q'), 'Musterstadt & old town');
    assert.equal(init.credentials, 'omit');
    return new Response(JSON.stringify({ features: [feature] }));
  });
  const signal = new AbortController().signal;
  const first = await searchAddresses('  Musterstadt & old town  ', signal);
  const second = await searchAddresses('Musterstadt & old town', signal);
  assert.deepEqual(first, second);
  assert.equal(calls, 1);
});

test('short queries never send requests and service throttling has a useful error', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('', { status: 429 }); });
  const signal = new AbortController().signal;
  await assert.rejects(searchAddresses('ab', signal), /between 3 and 300/);
  assert.equal(calls, 0);
  await assert.rejects(searchAddresses('A unique throttled address', signal), /busy/);
});
