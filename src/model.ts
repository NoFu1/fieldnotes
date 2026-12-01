export interface Photo {
  path: string;
  name: string;
  size: number;
  author: string;
  copyright: string;
  latitude: number | null;
  longitude: number | null;
  conflicts: string[];
}
export interface Changes {
  author?: string;
  copyright?: string;
  latitude?: number;
  longitude?: number;
  clearGps?: boolean;
}
export interface WriteResult {
  path: string;
  success: boolean;
  error?: string;
  photo?: Photo;
  backupPath?: string | null;
}
export function coordinateChanges(latitude: string, longitude: string): Pick<Changes, 'latitude' | 'longitude'> {
  if (!latitude.trim() || !longitude.trim()) throw new Error('Enter both latitude and longitude.');
  const lat = Number(latitude),
    lng = Number(longitude);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new Error('Latitude must be between −90 and 90.');
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) throw new Error('Longitude must be between −180 and 180.');
  return {
    latitude: lat,
    longitude: lng
  };
}
export function commonValue(photos: Photo[], key: 'author' | 'copyright'): string {
  if (!photos.length) return '';
  return photos.every(p => p[key] === photos[0][key]) ? photos[0][key] : 'Mixed values';
}
export function validateTextMetadata(changes: Changes): void {
  for (const [key, label, limit] of [['author', 'Author', 32], ['copyright', 'Copyright', 128]] as const) {
    const value = changes[key];
    if (value === undefined) continue;
    if (new TextEncoder().encode(value).length > limit) throw new Error(`${label} must fit within ${limit} UTF-8 bytes for IPTC compatibility.`);
    if (/[\0\n\r]/.test(value)) throw new Error(`${label} must be a single line without control characters.`);
  }
}
