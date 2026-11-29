/**
 * Arcane Map Builder 1.0 — custom map persistence (migration 0041).
 *
 * The Worker is the authority: every body is re-sanitized and re-validated here with the shared
 * core (`src/game/maps`), status is computed server-side (a client cannot declare a map READY),
 * ownership is checked on every write and revisions are immutable rows guarded by their PK
 * (optimistic concurrency through `baseRevision`). Share codes give read/use/duplicate only.
 * Nothing here grants crystals, cards, XP, RP or any progression.
 */
import type { D1Database, D1PreparedStatement, Env } from './db';
import { error, json } from './http';
import {
  customMapRef,
  customPvpMap,
  parseCustomMapRef,
  mapStatus,
  sanitizeCustomMap,
  serializeCustomMap,
  validateCustomMap,
  type CustomMapBody,
  type MapStatus,
} from '../../src/game/maps/custom-map';
import { CUSTOM_MAP_LIMITS } from '../../src/game/maps/limits';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DAY_MS = 24 * 3600_000;
/** Envelope around a 4 KB body (`{ baseRevision, map }`). */
const MAX_REQUEST_BYTES = 8 * 1024;

export interface CustomMapDeps {
  now(): number;
  random(bytes: number): Uint8Array;
}
const defaultDeps: CustomMapDeps = {
  now: () => Date.now(),
  random: (n) => crypto.getRandomValues(new Uint8Array(n)),
};
const token = (deps: CustomMapDeps, n: number) => Array.from(deps.random(n), (b) => ALPHABET[b % 32]).join('');
export const newMapId = (deps: CustomMapDeps = defaultDeps) => 'map_' + token(deps, 16);
/** 10 chars × 5 bits = 50 bits, independent from the id: not guessable, not enumerable. */
export const newShareCode = (deps: CustomMapDeps = defaultDeps) => token(deps, 10);
export const SHARE_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{10}$/;
const MAP_ID_PATTERN = /^map_[A-HJ-NP-Z2-9]{16}$/;

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

interface MapRow {
  id: string;
  owner_id: number;
  share_code: string;
  name: string;
  status: MapStatus;
  current_revision: number;
  source_map_id: string | null;
  source_revision: number | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}
interface RevisionRow {
  revision: number;
  body: string;
  body_hash: string;
  status: MapStatus;
  created_at: number;
}

/** The owner's view: includes the share code (only READY maps can be resolved by it). */
function ownView(row: MapRow, body: CustomMapBody) {
  return {
    id: row.id,
    revision: row.current_revision,
    status: row.status,
    shareCode: row.share_code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    source: row.source_map_id ? { revision: row.source_revision } : null,
    map: body,
  };
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_REQUEST_BYTES) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const ownMap = (db: D1Database, ownerId: number, id: string) =>
  db.prepare('SELECT * FROM tactics_custom_maps WHERE id = ? AND owner_id = ? AND deleted_at IS NULL').bind(id, ownerId).first<MapRow>();
const revisionOf = (db: D1Database, id: string, revision: number) =>
  db
    .prepare('SELECT revision, body, body_hash, status, created_at FROM tactics_custom_map_revisions WHERE map_id = ? AND revision = ?')
    .bind(id, revision)
    .first<RevisionRow>();
/** Latest READY revision of a live map behind a share code (drafts are never shared). */
async function sharedRevision(db: D1Database, code: string) {
  const row = await db
    .prepare('SELECT * FROM tactics_custom_maps WHERE share_code = ? AND deleted_at IS NULL')
    .bind(code)
    .first<MapRow>();
  if (!row) return null;
  const rev = await db
    .prepare(
      "SELECT revision, body, body_hash, status, created_at FROM tactics_custom_map_revisions WHERE map_id = ? AND status = 'READY' ORDER BY revision DESC LIMIT 1",
    )
    .bind(row.id)
    .first<RevisionRow>();
  return rev ? { row, rev } : null;
}

/**
 * Durable reservations a revision may have. Each one is written by a SINGLE conditional statement
 * (`RESERVABLE_REVISION`), so against pruning (another serialized D1 write) either the reservation
 * lands first and the revision is protected, or pruning lands first and the reservation is refused.
 *  - match: forever (history name and reference);
 *  - room: while the lobby has not expired, or while a started match is still running (a finished
 *    match is then protected by its match row, written in the same batch that finishes the room);
 *  - invite: while PENDING and not expired, or ACCEPTED for the accept transition/recovery window
 *    (`INVITE_ACCEPT_RECOVERY_MS`). The room it opens reserves the revision by itself (same
 *    conditional statement) before that window ends; afterwards an accepted invite holds nothing.
 * Rejected, cancelled, expired invites and unstarted expired lobbies release the revision, so a
 * partial failure (e.g. a room row whose Durable Object never saved) cannot hold it forever.
 */
/**
 * How long an accepted invite may still (re)open its room, and protects its revision while doing
 * so. Time-based: release never depends on further social traffic.
 */
export const INVITE_ACCEPT_RECOVERY_MS = 5 * 60_000;
const unreferenced = (now: number, team: boolean) => {
  const t = Math.trunc(now); // server clock, integer: inlined to keep one bind order per statement
  return `
  NOT EXISTS (SELECT 1 FROM tactics_pvp_matches m WHERE m.map_id = 'custom:' || r.map_id || '@' || r.revision)
${team ? TEAM_REFERENCES(t) : ''}
  AND NOT EXISTS (SELECT 1 FROM tactics_pvp_rooms o WHERE o.map_ref = 'custom:' || r.map_id || '@' || r.revision
    AND (o.expires_at > ${t} OR (o.started_at IS NOT NULL AND o.finished_at IS NULL)))
  AND NOT EXISTS (SELECT 1 FROM tactics_pvp_invites i WHERE i.map_id = 'custom:' || r.map_id || '@' || r.revision
    AND ((i.status = 'ACCEPTED' AND i.responded_at > ${t - INVITE_ACCEPT_RECOVERY_MS}) OR (i.status = 'PENDING' AND i.expires_at > ${t})))`;
};
/**
 * Arcane Team Battles (0042): 2v2 matches, rooms and invites reserve revisions exactly like their
 * 1v1 counterparts. Only added when the schema has them, so a Worker running before 0042 is applied
 * (or after a Worker rollback) keeps saving maps with the 1v1 predicate.
 */
const TEAM_REFERENCES = (t: number) => `
  AND NOT EXISTS (SELECT 1 FROM tactics_team_matches tm WHERE tm.map_id = 'custom:' || r.map_id || '@' || r.revision)
  AND NOT EXISTS (SELECT 1 FROM tactics_team_rooms tr WHERE tr.map_ref = 'custom:' || r.map_id || '@' || r.revision
    AND (tr.expires_at > ${t} OR (tr.started_at IS NOT NULL AND tr.finished_at IS NULL)))
  AND NOT EXISTS (SELECT 1 FROM tactics_team_invites ti WHERE ti.map_id = 'custom:' || r.map_id || '@' || r.revision
    AND ((ti.status = 'ACCEPTED' AND ti.responded_at > ${t - INVITE_ACCEPT_RECOVERY_MS}) OR (ti.status = 'PENDING' AND ti.expires_at > ${t})))`;
let teamSchemaSeen = false;
/** True once 0042 exists (cached per isolate only when present: it never disappears). */
export async function hasTeamSchema(db: D1Database): Promise<boolean> {
  if (teamSchemaSeen) return true;
  const row = await db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'tactics_team_invites'").first().catch(() => null);
  teamSchemaSeen = !!row;
  return teamSchemaSeen;
}

/**
 * Atomic reservation guard for `INSERT ... SELECT ... WHERE <this>` / `UPDATE ... WHERE <this>`:
 * the exact revision still exists, is READY and its map is live. Binds: (mapId, revision).
 */
export const RESERVABLE_REVISION = `EXISTS (SELECT 1 FROM tactics_custom_map_revisions rr JOIN tactics_custom_maps rm ON rm.id = rr.map_id
  WHERE rr.map_id = ? AND rr.revision = ? AND rr.status = 'READY' AND rm.deleted_at IS NULL)`;

/**
 * Retention (runs inside the writing batch, so it sees the exact committed state):
 *  1. `mapId`: revisions older than `keepFrom` (the latest `revisionsKept` stay), except the
 *     current one, the latest READY one (served by the share code) and any referenced one.
 *  2. Always: unreferenced revisions of the owner's DELETED maps.
 * Never a revision younger than the write window: rate limiting counts revision rows, so pruning
 * can never refund writes (no create/delete or save/prune loop bypasses the limits).
 */
function pruneStatements(db: D1Database, ownerId: number, mapId: string | null, keepFrom: number, now: number, team: boolean): D1PreparedStatement[] {
  const settled = now - CUSTOM_MAP_LIMITS.writeWindowMs;
  return [
    ...(mapId
      ? [
          db
            .prepare(
              `DELETE FROM tactics_custom_map_revisions AS r
               WHERE r.map_id = ? AND r.owner_id = ? AND r.revision < ? AND r.created_at < ?
                 AND r.revision <> (SELECT current_revision FROM tactics_custom_maps WHERE id = r.map_id)
                 AND r.revision <> COALESCE((SELECT max(x.revision) FROM tactics_custom_map_revisions x WHERE x.map_id = r.map_id AND x.status = 'READY'), 0)
                 AND ${unreferenced(now, team)}`,
            )
            .bind(mapId, ownerId, keepFrom, settled),
        ]
      : []),
    db
      .prepare(
        `DELETE FROM tactics_custom_map_revisions AS r
         WHERE r.owner_id = ? AND r.created_at < ?
           AND r.map_id IN (SELECT id FROM tactics_custom_maps WHERE owner_id = ? AND deleted_at IS NOT NULL)
           AND ${unreferenced(now, team)}`,
      )
      .bind(ownerId, settled, ownerId),
  ];
}

async function recentWrites(db: D1Database, ownerId: number, now: number): Promise<number> {
  const r = await db
    .prepare('SELECT count(*) AS n FROM tactics_custom_map_revisions WHERE owner_id = ? AND created_at > ?')
    .bind(ownerId, now - CUSTOM_MAP_LIMITS.writeWindowMs)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

/** Strict body → normalized body + server-computed status, or a 400 response. */
function parseMap(raw: unknown): { body: CustomMapBody; status: MapStatus; text: string } | Response {
  const result = sanitizeCustomMap(raw);
  if (!result.ok) return error(400, 'INVALID_MAP', 'El mapa no es válido.', { errors: result.errors });
  const text = serializeCustomMap(result.body);
  return { body: result.body, status: mapStatus(result.body), text };
}

/**
 * New map row + revision 1, atomically and only while the account is under its active-map and
 * daily-creation limits (checked inside the INSERT, so parallel creates cannot exceed them).
 */
async function insertMap(
  db: D1Database,
  deps: CustomMapDeps,
  ownerId: number,
  parsed: { body: CustomMapBody; status: MapStatus; text: string },
  source: { id: string; revision: number } | null,
): Promise<Response> {
  const now = deps.now();
  if ((await recentWrites(db, ownerId, now)) >= CUSTOM_MAP_LIMITS.maxWritesPerWindow)
    return error(429, 'MAP_RATE_LIMIT', 'Demasiados cambios seguidos. Espera unos minutos.');
  const hash = await sha256(parsed.text);
  for (let attempt = 0; attempt < 3; attempt++) {
    const id = newMapId(deps),
      code = newShareCode(deps);
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO tactics_custom_maps (id, owner_id, share_code, name, status, current_revision, source_map_id, source_revision, created_at, updated_at)
             SELECT ?, ?, ?, ?, ?, 1, ?, ?, ?, ?
             WHERE (SELECT count(*) FROM tactics_custom_maps WHERE owner_id = ? AND deleted_at IS NULL) < ?
               AND (SELECT count(*) FROM tactics_custom_maps WHERE owner_id = ? AND created_at > ?) < ?`,
          )
          .bind(id, ownerId, code, parsed.body.name, parsed.status, source?.id ?? null, source?.revision ?? null, now, now,
            ownerId, CUSTOM_MAP_LIMITS.maxMapsPerAccount, ownerId, now - DAY_MS, CUSTOM_MAP_LIMITS.maxCreationsPerDay),
        db
          .prepare(
            `INSERT INTO tactics_custom_map_revisions (map_id, revision, owner_id, schema_version, body, body_hash, status, created_at)
             SELECT id, 1, owner_id, ?, ?, ?, ?, ? FROM tactics_custom_maps WHERE id = ?`,
          )
          .bind(parsed.body.schemaVersion, parsed.text, hash, parsed.status, now, id),
        ...pruneStatements(db, ownerId, null, 0, now, await hasTeamSchema(db)),
      ]);
    } catch (cause) {
      // Astronomically unlikely id/code collision: retry with fresh randomness.
      if (cause instanceof Error && /UNIQUE|PRIMARY KEY|constraint/i.test(cause.message)) continue;
      throw cause;
    }
    const row = await ownMap(db, ownerId, id);
    if (!row) return error(409, 'MAP_LIMIT', `Límite alcanzado: ${CUSTOM_MAP_LIMITS.maxMapsPerAccount} mapas activos o demasiados mapas nuevos hoy.`);
    return json({ map: ownView(row, parsed.body) }, 201);
  }
  return error(503, 'MAP_RETRY', 'No se pudo crear el mapa. Inténtalo de nuevo.');
}

async function saveRevision(db: D1Database, deps: CustomMapDeps, ownerId: number, id: string, input: Record<string, unknown>): Promise<Response> {
  const base = input.baseRevision;
  if (typeof base !== 'number' || !Number.isInteger(base) || base < 1) return error(400, 'BAD_REQUEST', 'Falta la revisión base.');
  const parsed = parseMap(input.map);
  if (parsed instanceof Response) return parsed;
  const row = await ownMap(db, ownerId, id);
  if (!row) return error(404, 'MAP_NOT_FOUND', 'Mapa no encontrado.');
  if (row.current_revision !== base)
    return error(409, 'REVISION_CONFLICT', 'El mapa cambió en otra sesión. Recarga antes de guardar.', { currentRevision: row.current_revision });
  const current = await revisionOf(db, id, base);
  const hash = await sha256(parsed.text);
  if (current?.body_hash === hash) return json({ map: ownView(row, parsed.body), unchanged: true });
  const now = deps.now();
  if ((await recentWrites(db, ownerId, now)) >= CUSTOM_MAP_LIMITS.maxWritesPerWindow)
    return error(429, 'MAP_RATE_LIMIT', 'Demasiados cambios seguidos. Espera unos minutos.');
  const next = base + 1;
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO tactics_custom_map_revisions (map_id, revision, owner_id, schema_version, body, body_hash, status, created_at)
           SELECT id, ?, owner_id, ?, ?, ?, ?, ? FROM tactics_custom_maps
           WHERE id = ? AND owner_id = ? AND current_revision = ? AND deleted_at IS NULL`,
        )
        .bind(next, parsed.body.schemaVersion, parsed.text, hash, parsed.status, now, id, ownerId, base),
      db
        .prepare(
          `UPDATE tactics_custom_maps SET current_revision = ?, name = ?, status = ?, updated_at = ?
           WHERE id = ? AND owner_id = ? AND current_revision = ? AND deleted_at IS NULL`,
        )
        .bind(next, parsed.body.name, parsed.status, now, id, ownerId, base),
      // Same transaction: retention runs against exactly the rows this save produced.
      ...pruneStatements(db, ownerId, id, next - CUSTOM_MAP_LIMITS.revisionsKept + 1, now, await hasTeamSchema(db)),
    ]);
  } catch (cause) {
    if (cause instanceof Error && /UNIQUE|PRIMARY KEY|constraint/i.test(cause.message))
      return error(409, 'REVISION_CONFLICT', 'El mapa cambió en otra sesión. Recarga antes de guardar.');
    throw cause;
  }
  const saved = await revisionOf(db, id, next);
  const after = await ownMap(db, ownerId, id);
  if (!after || !saved || saved.body_hash !== hash || after.current_revision !== next)
    return error(409, 'REVISION_CONFLICT', 'El mapa cambió en otra sesión. Recarga antes de guardar.', { currentRevision: after?.current_revision ?? null });
  return json({ map: ownView(after, parsed.body) });
}

/** Routes `/api/tactics/maps*` for a signed-in caller; null when the path is not ours. */
export async function customMapRoute(
  request: Request,
  env: Pick<Env, 'DB'>,
  caller: { userId: number },
  deps: CustomMapDeps = defaultDeps,
): Promise<Response | null> {
  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  if (path !== '/api/tactics/maps' && !path.startsWith('/api/tactics/maps/')) return null;
  const db = env.DB,
    me = caller.userId,
    method = request.method;
  const parts = path.split('/').slice(4); // after /api/tactics/maps
  if (parts.length === 0) {
    if (method === 'GET') {
      const rows = await db
        .prepare(
          `SELECT m.*, r.body AS body FROM tactics_custom_maps m
           JOIN tactics_custom_map_revisions r ON r.map_id = m.id AND r.revision = m.current_revision
           WHERE m.owner_id = ? AND m.deleted_at IS NULL ORDER BY m.updated_at DESC LIMIT ?`,
        )
        .bind(me, CUSTOM_MAP_LIMITS.maxMapsPerAccount)
        .all<MapRow & { body: string }>();
      return json({ maps: rows.results.map((row) => ownView(row, JSON.parse(row.body) as CustomMapBody)), limits: CUSTOM_MAP_LIMITS });
    }
    if (method === 'POST') {
      const input = await readBody(request);
      if (!input) return error(400, 'BAD_REQUEST', 'Solicitud inválida.');
      const parsed = parseMap(input.map);
      if (parsed instanceof Response) return parsed;
      return insertMap(db, deps, me, parsed, null);
    }
    return error(405, 'BAD_METHOD', 'Método no permitido.');
  }
  if (parts[0] === 'shared' && parts.length === 2) {
    if (method !== 'GET') return error(405, 'BAD_METHOD', 'Método no permitido.');
    const code = (parts[1] ?? '').toUpperCase();
    const found = SHARE_CODE_PATTERN.test(code) ? await sharedRevision(db, code) : null;
    if (!found) return error(404, 'SHARED_MAP_NOT_FOUND', 'No hay ningún mapa jugable con ese código.');
    // Never the owner, the internal id or drafts: only the playable body.
    return json({ shared: { code, revision: found.rev.revision, status: found.rev.status, updatedAt: found.rev.created_at, map: JSON.parse(found.rev.body) } });
  }
  if (parts[0] === 'import' && parts.length === 1) {
    if (method !== 'POST') return error(405, 'BAD_METHOD', 'Método no permitido.');
    const input = await readBody(request);
    const code = typeof input?.code === 'string' ? input.code.trim().toUpperCase() : '';
    const found = SHARE_CODE_PATTERN.test(code) ? await sharedRevision(db, code) : null;
    if (!found) return error(404, 'SHARED_MAP_NOT_FOUND', 'No hay ningún mapa jugable con ese código.');
    const parsed = parseMap(JSON.parse(found.rev.body));
    if (parsed instanceof Response) return parsed;
    return insertMap(db, deps, me, parsed, { id: found.row.id, revision: found.rev.revision });
  }
  const id = parts[0] ?? '';
  if (!MAP_ID_PATTERN.test(id)) return error(404, 'MAP_NOT_FOUND', 'Mapa no encontrado.');
  if (parts.length === 2 && parts[1] === 'duplicate') {
    if (method !== 'POST') return error(405, 'BAD_METHOD', 'Método no permitido.');
    const row = await ownMap(db, me, id);
    const rev = row && (await revisionOf(db, id, row.current_revision));
    if (!row || !rev) return error(404, 'MAP_NOT_FOUND', 'Mapa no encontrado.');
    const body = JSON.parse(rev.body) as CustomMapBody;
    const suffix = ' (copia)';
    const name = [...body.name].slice(0, CUSTOM_MAP_LIMITS.maxNameLength - suffix.length).join('') + suffix;
    const parsed = parseMap({ ...body, name });
    if (parsed instanceof Response) return parsed;
    return insertMap(db, deps, me, parsed, { id, revision: rev.revision });
  }
  if (parts.length !== 1) return error(404, 'NOT_FOUND', 'Not found');
  if (method === 'GET') {
    const row = await ownMap(db, me, id);
    const rev = row && (await revisionOf(db, id, row.current_revision));
    if (!row || !rev) return error(404, 'MAP_NOT_FOUND', 'Mapa no encontrado.');
    const body = JSON.parse(rev.body) as CustomMapBody;
    return json({ map: ownView(row, body), issues: validateCustomMap(body) });
  }
  if (method === 'PUT') {
    const input = await readBody(request);
    if (!input) return error(400, 'BAD_REQUEST', 'Solicitud inválida.');
    return saveRevision(db, deps, me, id, input);
  }
  if (method === 'DELETE') {
    // Logical delete: revisions stay for matches/history that froze them; the share code dies.
    if (!(await ownMap(db, me, id))) return error(404, 'MAP_NOT_FOUND', 'Mapa no encontrado.');
    const now = deps.now();
    await db.batch([
      db
        .prepare('UPDATE tactics_custom_maps SET deleted_at = ?, updated_at = ? WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
        .bind(now, now, id, me),
      ...pruneStatements(db, me, null, 0, now, await hasTeamSchema(db)),
    ]);
    return json({ deleted: true });
  }
  return error(405, 'BAD_METHOD', 'Método no permitido.');
}

/**
 * Room admission (phase 3 integration point, used once Negation 2.0 is merged): resolves one exact
 * READY revision the caller may play — their own live map, or one reached through its share code —
 * and returns the full frozen definition the room copies. Never called on Ranked or Story paths.
 */
export async function resolvePlayableMap(
  db: D1Database,
  userId: number,
  selector: { mapId?: unknown; code?: unknown; revision?: unknown },
): Promise<{ ref: string; revision: number; name: string; body: CustomMapBody; pvp: ReturnType<typeof customPvpMap> } | { error: string }> {
  const revision = selector.revision;
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) return { error: 'INVALID_MAP' };
  let row: MapRow | null = null;
  if (typeof selector.mapId === 'string' && MAP_ID_PATTERN.test(selector.mapId)) row = await ownMap(db, userId, selector.mapId);
  else if (typeof selector.code === 'string' && SHARE_CODE_PATTERN.test(selector.code.toUpperCase()))
    row = await db.prepare('SELECT * FROM tactics_custom_maps WHERE share_code = ? AND deleted_at IS NULL').bind(selector.code.toUpperCase()).first<MapRow>();
  if (!row) return { error: 'INVALID_MAP' };
  const rev = await revisionOf(db, row.id, revision);
  if (!rev || rev.status !== 'READY') return { error: 'INVALID_MAP' };
  // Defense in depth: stored bodies are re-validated with the current rules before any match.
  const parsed = sanitizeCustomMap(JSON.parse(rev.body));
  if (!parsed.ok || validateCustomMap(parsed.body).length) return { error: 'INVALID_MAP' };
  return { ref: customMapRef(row.id, revision), revision, name: parsed.body.name, body: parsed.body, pvp: customPvpMap(parsed.body, row.id, revision) };
}

/** The room-facing frozen definition (what PvP rooms store as `customMap`). */
export type FrozenRoomMap = { ref: string; name: string; revision: number; map: CustomMapBody; pvp: ReturnType<typeof customPvpMap> };
export const frozenRoomMap = (r: { ref: string; name: string; revision: number; body: CustomMapBody; pvp: ReturnType<typeof customPvpMap> }): FrozenRoomMap =>
  ({ ref: r.ref, name: r.name, revision: r.revision, map: r.body, pvp: r.pvp });

/**
 * Server-internal re-resolution of a reference whose ACCESS was already checked (a friend invite
 * stores `custom:<id>@<rev>` only after `resolvePlayableMap` succeeded for the inviter). The map
 * must still be live and the revision READY and valid; never exposed to client input directly.
 */
export async function resolveMapRef(db: D1Database, ref: unknown): Promise<FrozenRoomMap | null> {
  const parsed = parseCustomMapRef(ref);
  if (!parsed) return null;
  const row = await db.prepare('SELECT * FROM tactics_custom_maps WHERE id = ? AND deleted_at IS NULL').bind(parsed.mapId).first<MapRow>();
  const rev = row && (await revisionOf(db, row.id, parsed.revision));
  if (!rev || rev.status !== 'READY') return null;
  const body = sanitizeCustomMap(JSON.parse(rev.body));
  if (!body.ok || validateCustomMap(body.body).length) return null;
  return { ref: customMapRef(parsed.mapId, parsed.revision), name: body.body.name, revision: parsed.revision, map: body.body, pvp: customPvpMap(body.body, parsed.mapId, parsed.revision) };
}

/** Public preview of a frozen reference (invites): name, revision, layout and ambience only. */
export async function mapRefPreview(db: D1Database, ref: unknown): Promise<{ name: string; revision: number; layout: string[]; ambience: string } | null> {
  const parsed = parseCustomMapRef(ref);
  if (!parsed) return null;
  try {
    const rev = await revisionOf(db, parsed.mapId, parsed.revision);
    if (!rev) return null;
    const body = JSON.parse(rev.body) as CustomMapBody;
    return { name: body.name, revision: parsed.revision, layout: body.layout, ambience: body.ambience };
  } catch {
    return null;
  }
}
