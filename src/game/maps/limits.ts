/**
 * Arcane Map Builder 1.0: every tunable limit in one place (client editor, shared validator and
 * Worker read the same values). Engine bounds (`BOARD_LIMITS`, 3–10 × 3–12) are wider, so every
 * value here is a stricter product limit, never an engine change.
 */
export const CUSTOM_MAP_LIMITS = {
  minRows: 5,
  maxRows: 10,
  minColumns: 5,
  maxColumns: 12,
  maxTiles: 120,
  /** Active (not deleted) maps per account. */
  maxMapsPerAccount: 20,
  /** UTF-8 bytes of the serialized map body (`JSON.stringify(body)`). */
  maxBodyBytes: 4096,
  maxNameLength: 40,
  maxDescriptionLength: 160,
  /** Walkable tiles (obstacles excluded) ÷ all tiles. */
  minWalkableRatio: 0.5,
  /** Manhattan distance between any two spawns of opposing teams. */
  minOpposingSpawnDistance: 4,
  /** Spawns per team: 1 is enough for 1v1, 2 makes the map 2v2-ready. */
  maxSpawnsPerTeam: 2,
  minSpawnsPerTeam: 1,
  /**
   * Revision retention: the latest 20 revisions of a map are always kept; older ones are pruned
   * on save unless protected (current, latest READY, referenced by a room/match/invite, or younger
   * than the write window). Editing never gets blocked by a revision cap.
   */
  revisionsKept: 20,
  /** Writes (create, save, duplicate, import) per account inside the rolling window. */
  maxWritesPerWindow: 30,
  writeWindowMs: 10 * 60_000,
  /** Maps created (create, duplicate, import) per account per rolling day, deleted ones included. */
  maxCreationsPerDay: 40,
} as const;

export type CustomMapLimits = typeof CUSTOM_MAP_LIMITS;
