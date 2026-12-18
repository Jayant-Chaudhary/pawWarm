export function isValidCoordinates(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Snaps exact coordinates to a ~0.01-degree grid (~1.1 km) so unverified
 * or unassigned volunteers never receive exact street-level coordinates.
 */
export function toCoarseCoordinates(
  lat: number,
  lng: number,
): { coarseLat: number; coarseLng: number } {
  const roundToTwo = (n: number) => Math.round(n * 100) / 100;
  return {
    coarseLat: roundToTwo(lat),
    coarseLng: roundToTwo(lng),
  };
}
