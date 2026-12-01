export interface AddressResult {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
}

// Photon returns GeoJSON coordinates in longitude, latitude order.
export function parseAddressResults(data: unknown): AddressResult[] {
  if (!data || typeof data !== 'object' || !('features' in data) || !Array.isArray(data.features)) {
    throw new Error('The address service returned an invalid response.');
  }
  const results: AddressResult[] = [];
  const seen = new Set<string>();
  for (const feature of data.features) {
    if (!feature || feature.geometry?.type !== 'Point') continue;
    const coordinates = feature.geometry.coordinates;
    if (!Array.isArray(coordinates)) continue;
    const [longitude, latitude] = coordinates;
    if (typeof latitude !== 'number' || typeof longitude !== 'number' || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    const p = feature.properties || {};
    const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
    const street = [text(p.street), text(p.housenumber)].filter(Boolean).join(' ');
    const locality = [text(p.postcode), text(p.city || p.town || p.village)].filter(Boolean).join(' ');
    const parts = [text(p.name), street, locality, text(p.state), text(p.country)].filter(Boolean);
    const label = [...new Set(parts)].join(', ');
    if (!label) continue;
    const id = `${longitude},${latitude}:${label}`;
    if (seen.has(id)) continue;
    seen.add(id);
    results.push({ id, label, latitude, longitude });
    if (results.length === 5) break;
  }
  return results;
}

const cache = new Map<string, AddressResult[]>();
export async function searchAddresses(query: string, signal: AbortSignal): Promise<AddressResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 3 || trimmed.length > 300) throw new Error('Enter an address or place between 3 and 300 characters.');
  const key = trimmed.toLocaleLowerCase();
  const cached = cache.get(key);
  if (cached) return cached;
  const url = new URL('https://photon.komoot.io/api/');
  url.searchParams.set('q', trimmed);
  url.searchParams.set('limit', '5');
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(response.status === 429 ? 'The address service is busy. Please try again later.' : 'Address search is unavailable. Please try again later.');
  const results = parseAddressResults(await response.json());
  if (cache.size >= 50) cache.delete(cache.keys().next().value!);
  cache.set(key, results);
  return results;
}
