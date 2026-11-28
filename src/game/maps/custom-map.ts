/**
 * Arcane Map Builder 1.0 — shared custom map core (editor, sandbox and Worker use this module).
 *
 * A custom map is DATA ONLY: a fixed legend of existing terrains/obstacles, a size, an ambience id
 * from a controlled list and spawns per team. There is no field for scripts, URLs, stats or
 * arbitrary legends, and the strict sanitizer rejects any extra key, so a client can never smuggle
 * rules into the engine. Every gameplay check reuses the engine itself (`validateScenario`,
 * `createBattle`, `computeReachable`) instead of a parallel re-implementation.
 */
import type { Pos } from '../domain/core/position';
import { manhattan, posKey } from '../domain/core/position';
import type { ScenarioDef, EnemySpawnDef } from '../domain/scenario';
import type { TerrainType } from '../domain/terrain/terrain';
import type { GameContent } from '../domain/content';
import { boardSizeErrors } from '../domain/board/board-size';
import { validateScenario } from '../domain/scenario-validation';
import { createBattle } from '../engine/setup';
import { computeReachable } from '../domain/board/pathfinding';
import { queryContext } from '../domain/context';
import { DEFAULT_CONTENT } from '../data';
import { mapScenario, mapSpawns, pvpMap, PVP_MAPS, type PvpMapDefinition } from '../pvp/maps';
import type { PvpMode } from '../pvp/dominion';
import { CUSTOM_MAP_LIMITS } from './limits';

export const CUSTOM_MAP_SCHEMA_VERSION = 1 as const;
export type MapTeam = 'A' | 'B';
export const MAP_TEAMS: readonly MapTeam[] = ['A', 'B'];

/**
 * The only tiles a custom map may contain. Chars `. # C H A` are the official PvP legend; the
 * others are existing scenario terrains/obstacles evaluated for 1.0 (see report). FIRE and ICE
 * are deliberately absent: they are temporary terrains created by cards (`canBeOverwritten`,
 * duration clocks, melt/slip rules), not permanent scenery.
 */
export const MAP_TILES = {
  '.': { name: 'Suelo', terrain: 'NORMAL', group: 'TERRAIN' },
  C: { name: 'Cobertura', terrain: 'COVER', group: 'TERRAIN' },
  A: { name: 'Runa arcana', terrain: 'ARCANE', group: 'TERRAIN' },
  H: { name: 'Peligro', terrain: 'HAZARD', group: 'TERRAIN' },
  L: { name: 'Lava', terrain: 'LAVA', group: 'TERRAIN' },
  S: { name: 'Humo', terrain: 'SMOKE', group: 'TERRAIN' },
  '#': { name: 'Vacío', terrain: 'VOID', group: 'GAP' },
  X: { name: 'Abismo', terrain: 'BLOCKED', group: 'GAP' },
  P: { name: 'Pilar', terrain: 'NORMAL', obstacleId: 'pillar', group: 'OBSTACLE' },
  R: { name: 'Escombros', terrain: 'NORMAL', obstacleId: 'rubble', group: 'OBSTACLE' },
} as const satisfies Record<string, { name: string; terrain: TerrainType; obstacleId?: string; group: 'TERRAIN' | 'GAP' | 'OBSTACLE' }>;
export type MapTileChar = keyof typeof MAP_TILES;
export const MAP_TILE_CHARS = Object.keys(MAP_TILES) as MapTileChar[];
const isTileChar = (ch: string): ch is MapTileChar => Object.hasOwn(MAP_TILES, ch);

/** Controlled list of existing battlefield dressings (presentation maps each to painted art). */
export const MAP_AMBIENCES = [
  { id: 'courtyard', name: 'Patio de las cenizas' },
  { id: 'weathered', name: 'Atalaya erosionada' },
  { id: 'ceremonial', name: 'Santuario de la vigilia' },
  { id: 'fractured', name: 'Galería quebrada' },
  { id: 'citadel', name: 'Ciudadela de guerra' },
] as const;
export type MapAmbienceId = (typeof MAP_AMBIENCES)[number]['id'];
const isAmbience = (id: unknown): id is MapAmbienceId => MAP_AMBIENCES.some((a) => a.id === id);

/** The versioned, declarative body. Identity, owner, revision and dates live beside it (D1). */
export interface CustomMapBody {
  schemaVersion: typeof CUSTOM_MAP_SCHEMA_VERSION;
  name: string;
  description: string;
  size: { columns: number; rows: number };
  ambience: MapAmbienceId;
  /** One string per row, one legend char per tile (`MAP_TILES`). */
  layout: string[];
  /** Up to two spawns per team: index 0 is the 1v1 spawn; two per team make the map 2v2-ready. */
  spawns: Record<MapTeam, Pos[]>;
}

export type MapStatus = 'DRAFT' | 'READY';
export interface CustomMapIssue {
  code:
    | 'SPAWNS_MISSING'
    | 'SPAWN_BLOCKED'
    | 'SPAWN_HAZARD'
    | 'SPAWN_OVERLAP'
    | 'SPAWNS_TOO_CLOSE'
    | 'WALKABLE_RATIO'
    | 'DISCONNECTED'
    | 'ENGINE';
  message: string;
  tiles?: Pos[];
  team?: MapTeam;
}
export type SanitizeResult = { ok: true; body: CustomMapBody } | { ok: false; errors: string[] };

const BODY_KEYS = ['schemaVersion', 'name', 'description', 'size', 'ambience', 'layout', 'spawns'];
const URL_PATTERN = /(https?:|www\.|:\/\/|javascript:|data:)/i;
// Control chars and the bidi overrides that could disguise a name.
// eslint-disable-next-line no-control-regex -- matching control characters is the point.
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const exactKeys = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export const bodyBytes = (body: unknown): number => new TextEncoder().encode(JSON.stringify(body)).length;

/** Deterministic serialization (key order fixed): what is stored, hashed and size-checked. */
export function serializeCustomMap(body: CustomMapBody): string {
  return JSON.stringify({
    schemaVersion: body.schemaVersion,
    name: body.name,
    description: body.description,
    size: { columns: body.size.columns, rows: body.size.rows },
    ambience: body.ambience,
    layout: [...body.layout],
    spawns: { A: body.spawns.A.map((p) => ({ x: p.x, y: p.y })), B: body.spawns.B.map((p) => ({ x: p.x, y: p.y })) },
  });
}

/**
 * STRUCTURAL check, strict: anything that is not exactly a v1 body is rejected (extra keys,
 * wrong types, chars outside the legend, out-of-range sizes, out-of-bounds spawns, unsafe text,
 * oversize payload). A body that passes can be stored as a DRAFT; `validateCustomMap` decides
 * whether it is playable (READY).
 */
export function sanitizeCustomMap(raw: unknown): SanitizeResult {
  const errors: string[] = [];
  if (!isRecord(raw) || !exactKeys(raw, BODY_KEYS)) return { ok: false, errors: ['SCHEMA: campos inesperados o ausentes.'] };
  if (raw.schemaVersion !== CUSTOM_MAP_SCHEMA_VERSION) return { ok: false, errors: ['SCHEMA_VERSION: versión de esquema no admitida.'] };
  const text = (value: unknown, label: string, max: number, required: boolean): string => {
    if (typeof value !== 'string') return errors.push(`TEXT: ${label} inválido.`), '';
    const trimmed = value.normalize('NFC').trim();
    if (required && !trimmed) errors.push(`TEXT: ${label} obligatorio.`);
    if ([...trimmed].length > max) errors.push(`TEXT: ${label} supera ${max} caracteres.`);
    if (UNSAFE_TEXT.test(trimmed)) errors.push(`TEXT: ${label} contiene caracteres no permitidos.`);
    if (URL_PATTERN.test(trimmed)) errors.push(`TEXT: ${label} no puede contener enlaces.`);
    return trimmed;
  };
  const name = text(raw.name, 'nombre', CUSTOM_MAP_LIMITS.maxNameLength, true);
  const description = text(raw.description, 'descripción', CUSTOM_MAP_LIMITS.maxDescriptionLength, false);
  if (!isAmbience(raw.ambience)) errors.push('AMBIENCE: ambientación no disponible.');
  const size = raw.size;
  if (!isRecord(size) || !exactKeys(size, ['columns', 'rows']) || !isInt(size.columns) || !isInt(size.rows))
    return { ok: false, errors: [...errors, 'SIZE: dimensiones inválidas.'] };
  const { columns, rows } = size as { columns: number; rows: number };
  const L = CUSTOM_MAP_LIMITS;
  if (rows < L.minRows || rows > L.maxRows || columns < L.minColumns || columns > L.maxColumns)
    errors.push(`SIZE: entre ${L.minRows}–${L.maxRows} filas y ${L.minColumns}–${L.maxColumns} columnas.`);
  if (rows * columns > L.maxTiles) errors.push(`SIZE: máximo ${L.maxTiles} casillas.`);
  errors.push(...boardSizeErrors({ rows, columns }).map((e) => `SIZE: ${e}`));
  const layout = raw.layout;
  if (!Array.isArray(layout) || layout.length !== rows || layout.some((row) => typeof row !== 'string' || row.length !== columns))
    return { ok: false, errors: [...errors, 'LAYOUT: el trazado no coincide con las dimensiones.'] };
  if ((layout as string[]).some((row) => [...row].some((ch) => !isTileChar(ch))))
    errors.push('LAYOUT: casilla desconocida.');
  const spawnsRaw = raw.spawns;
  if (!isRecord(spawnsRaw) || !exactKeys(spawnsRaw, ['A', 'B'])) return { ok: false, errors: [...errors, 'SPAWNS: formato inválido.'] };
  const spawns = { A: [] as Pos[], B: [] as Pos[] };
  for (const team of MAP_TEAMS) {
    const list = spawnsRaw[team];
    if (!Array.isArray(list) || list.length > L.maxSpawnsPerTeam) {
      errors.push(`SPAWNS: el equipo ${team} admite hasta ${L.maxSpawnsPerTeam} posiciones.`);
      continue;
    }
    for (const p of list) {
      if (!isRecord(p) || !exactKeys(p, ['x', 'y']) || !isInt(p.x) || !isInt(p.y) || p.x < 0 || p.y < 0 || p.x >= columns || p.y >= rows) {
        errors.push(`SPAWNS: posición fuera del tablero (equipo ${team}).`);
        continue;
      }
      spawns[team].push({ x: p.x, y: p.y });
    }
  }
  if (errors.length) return { ok: false, errors };
  const body: CustomMapBody = {
    schemaVersion: CUSTOM_MAP_SCHEMA_VERSION,
    name,
    description,
    size: { columns, rows },
    ambience: raw.ambience as MapAmbienceId,
    layout: [...(layout as string[])],
    spawns,
  };
  if (bodyBytes(JSON.parse(serializeCustomMap(body))) > L.maxBodyBytes) return { ok: false, errors: ['SIZE: el mapa supera 4 KB.'] };
  return { ok: true, body };
}

export const tileAtMap = (body: CustomMapBody, p: Pos): MapTileChar | undefined => {
  const ch = body.layout[p.y]?.[p.x];
  return ch !== undefined && isTileChar(ch) ? ch : undefined;
};
/** Walkable for a unit: terrain walkable and no movement-blocking obstacle. */
export function isWalkableTile(ch: MapTileChar | undefined, content: GameContent = DEFAULT_CONTENT): boolean {
  if (!ch) return false;
  const tile = MAP_TILES[ch];
  if ('obstacleId' in tile) return !content.obstacles[tile.obstacleId]?.blocksMovement;
  return content.terrain[tile.terrain]?.walkable !== false;
}
export function isHazardTile(ch: MapTileChar | undefined, content: GameContent = DEFAULT_CONTENT): boolean {
  return !!ch && !!content.terrain[MAP_TILES[ch].terrain]?.isHazard;
}

const legendFor = (): ScenarioDef['legend'] =>
  Object.fromEntries(
    MAP_TILE_CHARS.map((ch) => {
      const tile = MAP_TILES[ch];
      return [ch, 'obstacleId' in tile ? { obstacleId: tile.obstacleId } : tile.terrain === 'NORMAL' ? {} : { terrain: tile.terrain }];
    }),
  );

/** Presentation id: `custom_map:<ambience>` lets the renderer pick the dressing; rules ignore it. */
export const customScenarioId = (ambience: MapAmbienceId) => `custom_map:${ambience}`;

/** Enemies the local AI test fights on team B spawns (existing PvE units and AI, no new rules). */
export const AI_TEST_ENEMIES = ['orc_warrior', 'dark_shaman'] as const;
export type CustomScenarioMode = 'EXPLORE' | 'AI';

/**
 * Local sandbox scenario. EXPLORE: the champion alone on spawn A1 (walk, aim, check LoS);
 * AI: the existing PvE AI on team B spawns, objective ELIMINATE_ALL. Never used online.
 */
export function customMapScenario(body: CustomMapBody, heroId: string, mode: CustomScenarioMode = 'EXPLORE'): ScenarioDef {
  const hero = body.spawns.A[0] ?? { x: 0, y: 0 };
  const enemies: EnemySpawnDef[] =
    mode === 'AI'
      ? body.spawns.B.map((pos, i) => ({ id: `map-ai-${i + 1}`, enemyId: AI_TEST_ENEMIES[i % AI_TEST_ENEMIES.length]!, pos: { ...pos } }))
      : [];
  return {
    id: customScenarioId(body.ambience),
    name: body.name,
    description: body.description || 'Mapa personalizado',
    layout: [...body.layout],
    legend: legendFor(),
    hero: { heroId, pos: { ...hero } },
    structures: [],
    enemies,
    waves: [],
    objectives: mode === 'AI' ? [{ type: 'ELIMINATE_ALL' }] : [{ type: 'SURVIVE_ROUNDS', rounds: 99 }],
    defaultSeed: 1,
  };
}

/**
 * Online 1v1 view of a READY map (consumed by private rooms once Negation 2.0 is integrated).
 * The id is the stable history reference `custom:<mapId>@<revision>`.
 */
export function customPvpMap(body: CustomMapBody, mapId: string, revision: number): PvpMapDefinition & { legend: ScenarioDef['legend']; ambience: MapAmbienceId } {
  return {
    ambience: body.ambience,
    id: customMapRef(mapId, revision),
    name: body.name,
    description: body.description,
    allowedModes: ['DUEL'],
    layout: [...body.layout],
    playerSpawns: [{ ...body.spawns.A[0]! }, { ...body.spawns.B[0]! }],
    objectiveNodes: [],
    legend: legendFor(),
  };
}
export const customMapRef = (mapId: string, revision: number) => `custom:${mapId}@${revision}`;
export const isCustomMapRef = (id: unknown): boolean => typeof id === 'string' && id.startsWith('custom:');

/**
 * GAMEPLAY validation (READY when empty). Structural validity is assumed (`sanitizeCustomMap`).
 * Connectivity runs the engine's own pathfinding on a real battle built from the map, so a
 * READY map is exactly a map the engine can play.
 */
export function validateCustomMap(body: CustomMapBody, content: GameContent = DEFAULT_CONTENT): CustomMapIssue[] {
  const issues: CustomMapIssue[] = [];
  const L = CUSTOM_MAP_LIMITS;
  const all = MAP_TEAMS.flatMap((team) => body.spawns[team].map((pos) => ({ team, pos })));
  for (const team of MAP_TEAMS)
    if (body.spawns[team].length < L.minSpawnsPerTeam)
      issues.push({ code: 'SPAWNS_MISSING', team, message: `Falta la posición inicial del equipo ${team}.` });
  const seen = new Map<string, MapTeam>();
  for (const { team, pos } of all) {
    const ch = tileAtMap(body, pos);
    if (!isWalkableTile(ch, content)) issues.push({ code: 'SPAWN_BLOCKED', team, tiles: [pos], message: `Una posición del equipo ${team} está sobre una casilla no transitable.` });
    else if (isHazardTile(ch, content)) issues.push({ code: 'SPAWN_HAZARD', team, tiles: [pos], message: `Una posición del equipo ${team} está sobre terreno peligroso.` });
    if (seen.has(posKey(pos))) issues.push({ code: 'SPAWN_OVERLAP', team, tiles: [pos], message: 'Dos posiciones iniciales ocupan la misma casilla.' });
    seen.set(posKey(pos), team);
  }
  const close = body.spawns.A.flatMap((a) => body.spawns.B.filter((b) => manhattan(a, b) < L.minOpposingSpawnDistance).map((b) => [a, b]));
  if (close.length)
    issues.push({ code: 'SPAWNS_TOO_CLOSE', tiles: close.flat(), message: `Los equipos deben empezar a ${L.minOpposingSpawnDistance} casillas o más.` });
  const total = body.size.columns * body.size.rows;
  const walkable = body.layout.reduce((n, row) => n + [...row].filter((ch) => isWalkableTile(ch as MapTileChar, content)).length, 0);
  if (walkable / total < L.minWalkableRatio)
    issues.push({ code: 'WALKABLE_RATIO', message: `Al menos el ${Math.round(L.minWalkableRatio * 100)} % de las casillas debe ser transitable (${walkable}/${total}).` });
  // Engine compatibility + connectivity, only once spawns are sane (the engine needs a hero tile).
  if (!issues.some((i) => ['SPAWNS_MISSING', 'SPAWN_BLOCKED', 'SPAWN_OVERLAP'].includes(i.code))) {
    const scenario = customMapScenario(body, 'mage');
    const engineErrors = validateScenario(scenario, content);
    if (engineErrors.length) issues.push({ code: 'ENGINE', message: 'El motor no puede construir este mapa.' });
    else {
      const { state } = createBattle(scenario, content, 1);
      const hero = state.units.find((u) => u.kind === 'HERO')!;
      const reach = computeReachable(queryContext(state, content), hero);
      const cut = all.filter(({ pos }) => !reach.has(posKey(pos)));
      if (cut.length) issues.push({ code: 'DISCONNECTED', tiles: cut.map((c) => c.pos), message: 'Hay posiciones iniciales sin camino transitable entre ellas.' });
    }
  }
  return issues;
}
export const mapStatus = (body: CustomMapBody, content: GameContent = DEFAULT_CONTENT): MapStatus =>
  validateCustomMap(body, content).length ? 'DRAFT' : 'READY';

/* ---------------------------------- authoring helpers (pure) ---------------------------------- */

export function blankCustomMap(columns = 9, rows = 7, name = 'Nueva arena'): CustomMapBody {
  const mid = Math.floor(columns / 2);
  return {
    schemaVersion: CUSTOM_MAP_SCHEMA_VERSION,
    name,
    description: '',
    size: { columns, rows },
    ambience: 'courtyard',
    layout: Array.from({ length: rows }, () => '.'.repeat(columns)),
    spawns: { A: [{ x: mid, y: 0 }], B: [{ x: mid, y: rows - 1 }] },
  };
}

/** Official arena as an editable copy: exactly the board its 1v1 duel plays (original untouched). */
export function officialTemplate(mapId: string): CustomMapBody {
  const map = PVP_MAPS.find((m) => m.id === mapId);
  if (!map) throw Error('UNKNOWN_TEMPLATE');
  const layout = mapScenario(map, 'DUEL').layout;
  const [a, b] = mapSpawns(map, 'DUEL');
  return {
    schemaVersion: CUSTOM_MAP_SCHEMA_VERSION,
    name: `${map.name} (copia)`.slice(0, CUSTOM_MAP_LIMITS.maxNameLength),
    description: map.description.slice(0, CUSTOM_MAP_LIMITS.maxDescriptionLength),
    size: { columns: layout[0]!.length, rows: layout.length },
    ambience: map.id === 'shattered_sanctum' ? 'fractured' : map.id === 'broken_bridge' ? 'weathered' : 'courtyard',
    layout: [...layout],
    spawns: { A: [{ ...a }], B: [{ ...b }] },
  };
}

export type MapSymmetry = 'NONE' | 'POINT' | 'MIRROR';
/** Tiles a stroke at `p` paints: itself plus its mirror image (central or top/bottom mirror). */
export function symmetricTiles(body: Pick<CustomMapBody, 'size'>, p: Pos, symmetry: MapSymmetry): Pos[] {
  const { columns, rows } = body.size;
  const twin = symmetry === 'POINT' ? { x: columns - 1 - p.x, y: rows - 1 - p.y } : symmetry === 'MIRROR' ? { x: p.x, y: rows - 1 - p.y } : null;
  return twin && posKey(twin) !== posKey(p) ? [p, twin] : [p];
}

export function paintTiles(body: CustomMapBody, tiles: readonly Pos[], ch: MapTileChar): CustomMapBody {
  const layout = body.layout.map((row) => [...row]);
  for (const p of tiles) if (layout[p.y]?.[p.x] !== undefined) layout[p.y]![p.x] = ch;
  const next = layout.map((r) => r.join(''));
  return next.every((row, i) => row === body.layout[i]) ? body : { ...body, layout: next };
}
export const fillMap = (body: CustomMapBody, ch: MapTileChar): CustomMapBody => ({
  ...body,
  layout: body.layout.map((row) => ch.repeat(row.length)),
});

/** Keeps the top-left content; new tiles are floor; spawns outside the new bounds are dropped. */
export function resizeMap(body: CustomMapBody, columns: number, rows: number): CustomMapBody {
  const layout = Array.from({ length: rows }, (_, y) =>
    Array.from({ length: columns }, (_, x) => body.layout[y]?.[x] ?? '.').join(''),
  );
  const inside = (p: Pos) => p.x < columns && p.y < rows;
  return { ...body, size: { columns, rows }, layout, spawns: { A: body.spawns.A.filter(inside), B: body.spawns.B.filter(inside) } };
}

/**
 * Places a spawn of `team` at `p` (toggle off if one is already there). With symmetry on, the
 * opposing team receives the mirrored spawn at the same index. A full team replaces its last slot.
 */
export function placeSpawn(body: CustomMapBody, team: MapTeam, p: Pos, symmetry: MapSymmetry = 'NONE'): CustomMapBody {
  const other: MapTeam = team === 'A' ? 'B' : 'A';
  const same = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y;
  const spawns = { A: [...body.spawns.A], B: [...body.spawns.B] };
  const existing = spawns[team].findIndex((s) => same(s, p));
  if (existing >= 0) {
    spawns[team].splice(existing, 1);
    return { ...body, spawns };
  }
  // A tile holds one spawn: placing over the other team moves it.
  spawns[other] = spawns[other].filter((s) => !same(s, p));
  let index = spawns[team].length;
  if (index >= CUSTOM_MAP_LIMITS.maxSpawnsPerTeam) index = CUSTOM_MAP_LIMITS.maxSpawnsPerTeam - 1;
  spawns[team][index] = { ...p };
  const twin = symmetricTiles(body, p, symmetry)[1];
  if (twin) {
    spawns[team] = spawns[team].filter((s, i) => i === index || !same(s, twin));
    spawns[other] = spawns[other].filter((s) => !same(s, twin));
    const slot = Math.min(index, spawns[other].length);
    spawns[other][slot] = { ...twin };
  }
  return { ...body, spawns };
}

/* ------------------------------------ private room support ------------------------------------ */

/** What a room freezes and shows: the exact revision both players accept with «Listo». */
export interface RoomCustomMap {
  ref: string;
  name: string;
  revision: number;
  map: CustomMapBody;
}
export type CustomDuelMap = ReturnType<typeof customPvpMap>;

/** `custom:<mapId>@<revision>` → its parts (null when not a custom reference). */
export function parseCustomMapRef(ref: unknown): { mapId: string; revision: number } | null {
  const m = typeof ref === 'string' ? /^custom:(map_[A-HJ-NP-Z2-9]{16})@([1-9][0-9]{0,5})$/.exec(ref) : null;
  return m ? { mapId: m[1]!, revision: Number(m[2]) } : null;
}

/** The PvP map definition of a room: its frozen custom map, or an official arena. */
export function roomPvpMap(mapId: string | undefined, mode: PvpMode, custom?: RoomCustomMap | null): PvpMapDefinition & { legend?: ScenarioDef['legend']; ambience?: MapAmbienceId } {
  const ref = parseCustomMapRef(mapId);
  if (ref && custom && custom.ref === mapId) return customPvpMap(custom.map, ref.mapId, ref.revision);
  return pvpMap(mapId ?? 'classic', mode);
}
/** `mapScenario` + the custom legend when the map carries one (official maps: unchanged). */
export function roomScenario(map: PvpMapDefinition & { legend?: ScenarioDef['legend'] }, mode: PvpMode): ScenarioDef {
  const scenario = mapScenario(map, mode);
  return map.legend ? { ...scenario, legend: map.legend } : scenario;
}
