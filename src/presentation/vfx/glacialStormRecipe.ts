/** Selected B presentation cadence; never changes combat rules or authoritative time. */
export const GLACIAL_TILE_MS = 420;
export const GLACIAL_DISSIPATE_MS = 550;
export function glacialDuration(length: number, reduced: boolean): number {
  return reduced ? 120 : length * GLACIAL_TILE_MS + GLACIAL_DISSIPATE_MS;
}
export function glacialTravel(age: number, length: number, reduced: boolean) {
  return Math.min(Math.max(0, length - 1), reduced ? length - 1 : Math.max(0, age) / GLACIAL_TILE_MS);
}
