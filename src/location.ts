export interface CurrentLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export function parseCurrentLocation(value: unknown): CurrentLocation {
  if (!value || typeof value !== 'object') throw new Error('Your Mac did not return a valid location. Please try again.');
  const result = value as Record<string, unknown>;
  const { latitude, longitude, accuracy } = result;
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 || typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180 || typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy < 0) {
    throw new Error('Your Mac did not return a valid location. Please try again.');
  }
  return { latitude, longitude, accuracy };
}

export function formatLocationAccuracy(meters: number): string {
  return meters >= 1000 ? `±${(meters / 1000).toFixed(1)} km` : `±${Math.max(1, Math.round(meters))} m`;
}
