/**
 * Arcane Team Battles 1.0 — private 2v2 rooms (TeamMatchRoom Durable Object).
 *
 * Deliberately separate from PvPMatchRoom: its own namespace, endpoints, D1 registry (0042) and
 * history, so 1v1 rooms, Ranked, bots and their settlement are untouched. Reuses the shared
 * engine (src/game/team), loadout resolution, custom map resolution/reservation, readiness,
 * session-bound tickets (SEC-002) and maintenance/drain flags. No rewards of any kind: this file
 * never writes economy, Ranked, Mastery, Story or mission tables.
 */
import { PREPARATION_TIMEOUT_MS, READINESS_PROTOCOL, newPreparation, preparationBlocks, acknowledgePreparation, abortPreparation, type BattlePreparation } from '../../src/protocol/battleReadiness';
import { CONTENT_RELEASE, supportsRoomRelease } from '../../src/game/pvp/content-release';
import { fallbackDiscardUid, type GameState, type GameEvent, type Command } from '../../src/game';
import type { Loadout } from '../../src/game/pvp/duel';
import { applyTeam, createTeamBattle, expireTeamChain, teamEvents, teamSeatLeaves, teamView, TEAM_SEATS, SEAT_LABELS } from '../../src/game/team/team-battle';
import { DEFAULT_TEAM_MAP, teamCompatibleBody, teamMap, TEAM_MAPS } from '../../src/game/team/team-maps';
import { teamOf } from '../../src/game/domain/team/team-state';
import { parseCustomMapRef, type RoomCustomMap } from '../../src/game/maps/custom-map';
import { PVP_CONTENT, randomCode, serverLoadout, validCommand } from './pvp';
import { resolvePlayableMap, RESERVABLE_REVISION } from './customMaps';
import type { Env } from './db';
import { checkSession, recheckDue, SESSION_BINDING_RETRY, SESSION_RENEW_CLOSE, SESSION_REVOKED_CLOSE } from './sessionAuth';

/** Client/room protocol: old clients never reach (or misread) a 2v2 room. */
export const TEAM_PROTOCOL = 'team-battles-1';
export const TEAM_TURN_MS = 90_000;
export const TEAM_RECONNECT_MS = 60_000;
/**
 * Disconnection budget (2v2 only): each player may be disconnected for 120 s in total during a
 * match; one disconnection lasts at most 60 s. Reconnecting never restores consumed budget.
 */
export const TEAM_DISCONNECT_BUDGET_MS = 120_000;
export const TEAM_LOBBY_MS = 30 * 60_000;
/** Open team lobbies a player may host at once (same spirit as the 1v1 authored-room limit). */
const HOSTED_ROOM_LIMIT = 2;
export const TEAM_HISTORY_MODE = 'TEAM_2V2';

interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete?(key: string): Promise<boolean>;
  setAlarm(time: number): Promise<void>;
  deleteAlarm(): Promise<void>;
  transaction?<T>(callback: (storage: Storage) => Promise<T>): Promise<T>;
}
interface RoomContext {
  storage: Storage;
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
  acceptWebSocket(ws: Socket, tags?: string[]): void;
  getWebSockets(tag?: string): Socket[];
}
interface Socket extends WebSocket {
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): { seat: number; userId: number; sid?: string | null; sessionCheckedAt?: number; clientRelease?: string };
}
export interface TeamRoomNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}
export interface TeamMember {
  id: number;
  name: string;
  loadout: Loadout;
  ready: boolean;
  offlineAt: number | null;
  /** Server-measured disconnected time already consumed during the live match (ms). */
  disconnectUsedMs?: number;
  avatarId?: string | null;
  frameId?: string | null;
  titleId?: string | null;
  clientRelease?: string;
}
/**
 * Immutable preparation (the frozen lobby of ONE generation): exact participants per seat with
 * their approved loadouts, the exact map (official id or frozen custom revision), the generation
 * and the absolute deadline. Recovery rebuilds ONLY from this, never from the mutable lobby.
 */
export interface FrozenPreparation {
  matchId: string;
  at: number;
  deadline: number;
  seats: { userId: number; loadout: Loadout }[];
  mapId: string;
  customMap?: RoomCustomMap;
}
export interface TeamRoom {
  code: string;
  matchId: string;
  host: number;
  createdAt: number;
  expiresAt: number;
  version: number;
  /** Official team map id, or `custom:<id>@<rev>` with `customMap` frozen (2v2-compatible READY). */
  mapId: string;
  customMap?: RoomCustomMap;
  /** Index = seat (A1, B1, A2, B2). */
  members: (TeamMember | null)[];
  game: GameState | null;
  /** Turn deadline (paused while a chain is open: `turnRemainingMs`). */
  deadline: number | null;
  turnRemainingMs?: number;
  /** Turn time left, frozen while a living player is disconnected (resumes when all are back). */
  offlinePausedTurnMs?: number;
  /**
   * Durable preparation intent, written (with its alarm) BEFORE D1 reserves the four players and
   * cleared in the same save that persists the preparation. Its exact generation and absolute
   * deadline (the existing 60 s readiness timeout) let alarm/rehydration reconcile a partial failure.
   */
  pendingStart?: FrozenPreparation;
  preparation?: BattlePreparation;
  startedAt?: number | null;
  rulesRelease?: string;
  result: { winnerTeam: 0 | 1 | -1; reason: string; finishedAt: number } | null;
  commandCount: number;
  ticket: Record<string, { seat: number; userId: number; expires: number; sid: string }>;
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const fail = (status: number, code: string, message: string) => json({ error: { code, message } }, status);
const secret = () => crypto.randomUUID();
const isHeartbeat = (m: string | ArrayBuffer) => {
  if (typeof m !== 'string') return false;
  if (m === 'ping') return true;
  try { return (JSON.parse(m) as { type?: unknown })?.type === 'ping'; } catch { return false; }
};
const admissionsClosed = (env: Env) => env.CONTENT_RELEASE_DRAIN === '1' || env.RELEASE2_MAINTENANCE === '1';
const ROUTES = ['create', 'join', 'seat', 'map', 'loadout', 'ready', 'connect', 'leave', 'state', 'active', 'history'] as const;

/**
 * Release gate, same convention as MASTERY_* / RANKED_PRESEASON_*: `TEAM_BATTLES_ENABLED` absent or
 * '1' = open; '0' = closed, except (only while `TEAM_BATTLES_QA` is '1') the accounts listed in
 * `TEAM_BATTLES_QA_USERS`. Authentication, sessions, decks and rules are never relaxed.
 */
export function teamBattlesOpen(env: Pick<Env, 'TEAM_BATTLES_ENABLED' | 'TEAM_BATTLES_QA' | 'TEAM_BATTLES_QA_USERS'>, username: string): boolean {
  if (env.TEAM_BATTLES_ENABLED !== '0') return true;
  if (env.TEAM_BATTLES_QA !== '1') return false;
  return (env.TEAM_BATTLES_QA_USERS ?? '').split(',').map((u) => u.trim().toLowerCase()).filter(Boolean).includes(username.toLowerCase());
}

/* ------------------------------------------ outer Worker ------------------------------------------ */

/**
 * `/api/tactics/team/*`. Identity, loadouts (server-owned deck snapshots) and custom maps are
 * resolved here; the room only trusts these internal headers/fields (it has no public route).
 * `internal.inviteExpect`: a friend invite's exact identity (room code + map) checked by the room.
 */
export async function teamRoute(
  request: Request,
  env: Env,
  caller: { userId: number; username: string; sid?: string | null },
  internal?: { code?: string; inviteExpect?: { mapId: string } },
): Promise<Response> {
  if (!env.TEAM_ROOMS) return fail(503, 'TEAM_UNAVAILABLE', 'Las batallas por equipos no están disponibles.');
  const url = new URL(request.url);
  const op = url.pathname.replace(/\/+$/, '').split('/').pop() as (typeof ROUTES)[number];
  if (!ROUTES.includes(op)) return fail(404, 'NOT_FOUND', 'Not found');
  const db = env.DB, now = Date.now();
  if (!internal && url.searchParams.get('teamProtocol') !== TEAM_PROTOCOL)
    return fail(426, 'CLIENT_UPDATE_REQUIRED', 'Recarga el juego para usar las batallas por equipos.');
  if (op === 'active') {
    const available = teamBattlesOpen(env, caller.username);
    const row = await db.prepare(
      'SELECT r.code AS code FROM tactics_team_room_members m JOIN tactics_team_rooms r ON r.code = m.code WHERE m.user_id = ? AND r.expires_at > ? AND r.finished_at IS NULL ORDER BY m.joined_at DESC LIMIT 1',
    ).bind(caller.userId, now).first<{ code: string }>();
    return json({ code: row?.code ?? null, available });
  }
  if (op === 'history') return json(await teamHistory(db, caller.userId));
  // Controlled release: closed admissions stop NEW 2v2 admissions only (open lobbies, live
  // matches, reconnects, leave and history keep working). Friend-invite accepts go through here
  // too (internal), so a closed account cannot enter a QA lobby by invitation.
  if (!teamBattlesOpen(env, caller.username) && ['create', 'join', 'ready', 'seat', 'map'].includes(op))
    return fail(503, 'TEAM_BATTLES_DISABLED', 'Las Batallas por Equipos todavía no están disponibles.');
  let body: Record<string, unknown> = {};
  if (request.method !== 'GET') {
    const raw = await request.text();
    if (raw.length > 8192) return fail(413, 'TOO_LARGE', 'Solicitud demasiado grande.');
    try { body = raw ? JSON.parse(raw) : {}; } catch { return fail(400, 'BAD_REQUEST', 'Solicitud inválida.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'BAD_REQUEST', 'Solicitud inválida.');
  }
  // Server-owned fields: never accepted from a client.
  for (const key of ['loadout', 'customMapDef', 'inviteExpect', 'avatarId', 'frameId', 'titleId']) delete body[key];
  if (internal?.inviteExpect) body.inviteExpect = internal.inviteExpect;
  let code = String(internal?.code ?? body.code ?? url.searchParams.get('code') ?? '').trim().toUpperCase();
  if (op === 'create' || op === 'map') {
    if (body.customMap !== undefined && body.customMap !== null) {
      const selector = body.customMap;
      const resolved = await resolvePlayableMap(db, caller.userId, typeof selector === 'object' && selector ? (selector as Record<string, unknown>) : {});
      if ('error' in resolved) return fail(400, 'CUSTOM_MAP_UNAVAILABLE', 'Ese mapa personalizado no está disponible o no es jugable.');
      if (!teamCompatibleBody(resolved.body)) return fail(400, 'CUSTOM_MAP_NOT_2V2', 'Este mapa no tiene dos posiciones iniciales por equipo: no admite 2v2.');
      body.customMapDef = { ref: resolved.ref, name: resolved.name, revision: resolved.revision, map: resolved.body } satisfies RoomCustomMap;
    } else {
      try { body.mapId = teamMap(body.mapId ?? DEFAULT_TEAM_MAP).id; } catch { return fail(400, 'BAD_MAP', 'Mapa incompatible con 2v2.'); }
    }
  }
  if (op === 'create') {
    const open = await db.prepare('SELECT count(*) AS n FROM tactics_team_rooms WHERE host = ? AND expires_at > ? AND finished_at IS NULL').bind(caller.userId, now).first<{ n: number }>();
    if ((open?.n ?? 0) >= HOSTED_ROOM_LIMIT) return fail(429, 'TOO_MANY_ROOMS', 'Cierra tus salas por equipos pendientes primero.');
    code = 'T' + randomCode().slice(1);
  }
  if (!/^[A-Z2-9]{8}$/.test(code)) return fail(400, 'BAD_CODE', 'Código inválido.');
  if (op === 'create' || op === 'join' || op === 'loadout' || op === 'ready') {
    const own = await serverLoadout(env, caller, body.heroId, body.deckId);
    if (own instanceof Response) return own;
    body.loadout = own.loadout;
    body.avatarId = own.avatarId ?? null;
    body.frameId = own.frameId;
    body.titleId = own.titleId;
  }
  const headers = new Headers({ 'Content-Type': 'application/json', 'X-Team-User': String(caller.userId), 'X-Team-Name': encodeURIComponent(caller.username), 'X-Team-Client-Release': url.searchParams.get('clientRelease') ?? '', 'X-Team-Readiness': url.searchParams.get('readinessProtocol') ?? '' });
  if (caller.sid) headers.set('X-Team-Session', caller.sid);
  const room = env.TEAM_ROOMS.get(env.TEAM_ROOMS.idFromName(code));
  return room.fetch(new Request('https://team-room/' + op, { method: 'POST', headers, body: JSON.stringify({ ...body, code }) }));
}

/**
 * The caller's own finished 2v2 matches (separate category: never mixed with 1v1 or Ranked
 * statistics). Official vs custom map is explicit; no reward field exists because none is granted.
 */
export async function teamHistory(db: Env['DB'], userId: number) {
  const { results: mine } = await db.prepare(
    `SELECT p.match_id AS matchId, p.seat AS seat, p.team AS team, p.result AS result, m.map_id AS mapId, m.reason AS reason,
            m.rounds AS rounds, m.started_at AS startedAt, m.finished_at AS finishedAt
       FROM tactics_team_match_players p JOIN tactics_team_matches m ON m.match_id = p.match_id
      WHERE p.user_id = ? ORDER BY p.finished_at DESC LIMIT 20`,
  ).bind(userId).all<{ matchId: string; seat: number; team: number; result: string; mapId: string; reason: string; rounds: number; startedAt: number | null; finishedAt: number }>();
  const matches = [];
  for (const row of mine) {
    const { results: players } = await db.prepare(
      'SELECT p.seat AS seat, p.team AS team, p.champion AS heroId, p.final_status AS status, u.username AS name FROM tactics_team_match_players p JOIN users u ON u.id = p.user_id WHERE p.match_id = ? ORDER BY p.seat',
    ).bind(row.matchId).all<{ seat: number; team: number; heroId: string; status: string; name: string }>();
    matches.push({ ...row, mapKind: row.mapId.startsWith('custom:') ? 'CUSTOM' : 'OFFICIAL', players, rewards: 'NONE' });
  }
  const tally = { wins: 0, losses: 0, draws: 0 };
  for (const m of mine) {
    if (m.result === 'WIN') tally.wins++;
    else if (m.result === 'LOSS') tally.losses++;
    else tally.draws++;
  }
  return { matches, stats: { ...tally, total: mine.length } };
}

/* ------------------------------------------ Durable Object ------------------------------------------ */

export class TeamMatchRoom {
  private room: TeamRoom | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private ctx: RoomContext, private env: Env) {
    ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get<TeamRoom>('room')) ?? null;
      // Rehydration with an unfinished start: reconcile at once through the alarm (no client needed).
      if (this.room?.pendingStart && !this.room.game) await ctx.storage.setAlarm(Date.now());
    });
  }
  /** Every operation (HTTP, socket message, close, alarm) is serialized: no interleaving. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn).catch(async (error) => {
      this.room = (await this.ctx.storage.get<TeamRoom>('room')) ?? this.room;
      throw error;
    });
    this.queue = p.catch(() => {});
    return p;
  }
  private async save(extra: Record<string, unknown> = {}) {
    const r = this.room!;
    if (!r.result) this.syncTurnClock(Date.now());
    const persist = async (s: Storage) => { await Promise.all(Object.entries({ room: r, ...extra }).map(([k, v]) => s.put(k, v))); };
    if (this.ctx.storage.transaction) await this.ctx.storage.transaction(persist);
    else await persist(this.ctx.storage);
    if (r.result) return;
    const live = r.game && !preparationBlocks(r.preparation);
    const times = [
      r.expiresAt,
      r.deadline,
      r.preparation?.phase === 'PREPARING' ? r.preparation.deadline : null,
      // An unfinished start is reconciled within 2 s (and never later than its own deadline).
      r.pendingStart && !r.game ? Math.min(r.pendingStart.deadline, Date.now() + 2000) : null,
      live ? (r.game!.duel?.team?.chain?.deadline ?? null) : null,
      ...(live ? r.members.map((_m, seat) => this.reconnectDeadline(seat)) : []),
    ].filter((x): x is number => typeof x === 'number');
    await this.ctx.storage.setAlarm(Math.min(...times));
  }
  /** Live match (after the 4-client readiness, before the result). */
  private live(): boolean {
    const r = this.room;
    return !!r?.game && !r.result && !preparationBlocks(r.preparation);
  }
  private budgetLeft(m: TeamMember): number {
    return Math.max(0, TEAM_DISCONNECT_BUDGET_MS - (m.disconnectUsedMs ?? 0));
  }
  /** When the current disconnection of a living seat ends (min(60 s, budget left)); null if online. */
  private reconnectDeadline(seat: number): number | null {
    const r = this.room!, m = r.members[seat];
    if (!m || m.offlineAt === null || !this.live() || r.game!.duel!.team!.seats[seat]!.status !== 'ACTIVE') return null;
    const since = Math.max(m.offlineAt, r.startedAt ?? m.offlineAt);
    return since + Math.min(TEAM_RECONNECT_MS, this.budgetLeft(m));
  }
  /**
   * Turn clock vs disconnections: frozen (remaining kept) while any living player is offline,
   * resumed when everyone is back. Never extended, never reset. The chain keeps its own absolute
   * window (the turn is already paused in `turnRemainingMs` while a chain is open).
   */
  private syncTurnClock(now: number) {
    const r = this.room!;
    if (!this.live()) return;
    const meta = r.game!.duel!.team!;
    if (meta.chain) return;
    const anyOffline = r.members.some((m, i) => m && meta.seats[i]!.status === 'ACTIVE' && m.offlineAt !== null);
    if (anyOffline && r.deadline !== null) {
      r.offlinePausedTurnMs = Math.max(0, r.deadline - now);
      r.deadline = null;
    } else if (!anyOffline && r.deadline === null && r.offlinePausedTurnMs !== undefined) {
      r.deadline = now + r.offlinePausedTurnMs;
      delete r.offlinePausedTurnMs;
    }
  }
  /** A seat's socket is back. Consumes the real disconnected time once; a late return is too late. */
  private async reconnectSeat(seat: number, now = Date.now()) {
    const r = this.room!, m = r.members[seat]!;
    if (m.offlineAt === null) return;
    const deadline = this.reconnectDeadline(seat);
    if (deadline !== null && now >= deadline) {
      // The window already ended (late/missed alarm): the seat leaves; it may only watch.
      await this.abandon([seat], 'DISCONNECT');
      m.offlineAt = null;
      await this.save();
      return;
    }
    if (deadline !== null) m.disconnectUsedMs = Math.min(TEAM_DISCONNECT_BUDGET_MS, (m.disconnectUsedMs ?? 0) + Math.max(0, now - Math.max(m.offlineAt, r.startedAt ?? m.offlineAt)));
    m.offlineAt = null;
    r.version++;
    await this.save();
  }
  private seatOf(userId: number): number {
    return this.room ? this.room.members.findIndex((m) => m?.id === userId) : -1;
  }
  private view(seat: number, events: GameEvent[] = []) {
    const r = this.room!;
    const game = r.game ? teamView(r.game, seat, PVP_CONTENT) : null;
    return {
      kind: 'TEAM_2V2' as const,
      protocol: TEAM_PROTOCOL,
      code: r.code,
      matchId: r.matchId,
      version: r.version,
      expiresAt: r.expiresAt,
      deadline: r.deadline,
      turnRemainingMs: r.turnRemainingMs ?? null,
      turnPausedMs: r.offlinePausedTurnMs ?? null,
      /** Own disconnection budget left (ms); server-measured. */
      disconnectBudgetMs: r.members[seat] ? this.budgetLeft(r.members[seat]!) : null,
      host: this.seatOf(r.host),
      mapId: r.mapId,
      customMap: r.customMap ? { ref: r.customMap.ref, name: r.customMap.name, revision: r.customMap.revision, map: r.customMap.map } : null,
      ...(r.preparation ? { preparation: { id: r.preparation.id, phase: r.preparation.phase, deadline: r.preparation.deadline, activeAt: r.preparation.activeAt, ready: r.preparation.readySeats.includes(seat) } } : {}),
      seat,
      seats: r.members.map((m, i) => m ? {
        seat: i, label: SEAT_LABELS[i], team: teamOf(i), name: m.name, heroId: m.loadout.heroId,
        ...(i === seat ? { deckId: m.loadout.deckId } : {}),
        avatarId: m.avatarId ?? null, frameId: m.frameId ?? null, titleId: m.titleId ?? null,
        ready: m.ready, connected: m.offlineAt === null, host: m.id === r.host,
        reconnectDeadline: this.reconnectDeadline(i),
        status: r.game?.duel?.team?.seats[i]?.status ?? null,
      } : { seat: i, label: SEAT_LABELS[i], team: teamOf(i), empty: true as const }),
      result: r.result ? { winnerTeam: r.result.winnerTeam, reason: r.result.reason, finishedAt: r.result.finishedAt } : null,
      rewards: 'NONE' as const,
      game,
      events: r.game ? teamEvents(r.game, seat, events) : [],
    };
  }
  private broadcast(events: GameEvent[] = []) {
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment();
      if (!a.sid) { try { ws.close(SESSION_RENEW_CLOSE, 'SESSION_RENEW_REQUIRED'); } catch { /* closed */ } continue; }
      // A socket follows its seat; a seat that changed hands (lobby re-seating) is never fed.
      if (this.room?.members[a.seat]?.id !== a.userId) { try { ws.close(1000, 'SEAT_CHANGED'); } catch { /* closed */ } continue; }
      try { ws.send(JSON.stringify({ type: 'snapshot', ...this.view(a.seat, events) })); } catch { /* reconnect handles it */ }
    }
  }
  private async registerRoom(now: number): Promise<boolean> {
    const r = this.room!, db = this.env.DB;
    const ref = r.customMap ? parseCustomMapRef(r.customMap.ref) : null;
    // Quota + (custom) exact-revision reservation in ONE statement, atomic against pruning.
    const insert = ref
      ? db.prepare(`INSERT INTO tactics_team_rooms (code,host,created_at,expires_at,map_ref) SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM tactics_team_rooms WHERE host=? AND expires_at>? AND finished_at IS NULL) < ? AND ${RESERVABLE_REVISION} ON CONFLICT(code) DO NOTHING`)
        .bind(r.code, r.host, now, r.expiresAt, r.customMap!.ref, r.host, now, HOSTED_ROOM_LIMIT, ref.mapId, ref.revision)
      : db.prepare('INSERT INTO tactics_team_rooms (code,host,created_at,expires_at) SELECT ?,?,?,? WHERE (SELECT count(*) FROM tactics_team_rooms WHERE host=? AND expires_at>? AND finished_at IS NULL) < ? ON CONFLICT(code) DO NOTHING')
        .bind(r.code, r.host, now, r.expiresAt, r.host, now, HOSTED_ROOM_LIMIT);
    await db.batch([insert, db.prepare('INSERT INTO tactics_team_room_members (code,user_id,joined_at) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM tactics_team_rooms WHERE code=? AND host=?) ON CONFLICT DO NOTHING').bind(r.code, r.host, now, r.code, r.host)]);
    const row = await db.prepare('SELECT host FROM tactics_team_rooms WHERE code=?').bind(r.code).first<{ host: number }>();
    return row?.host === r.host;
  }
  /** 2v2 reservation identity in the shared table (never equal to a 1v1/Ranked room code). */
  private get reservationCode() { return 'team:' + this.room!.code; }
  /**
   * Admission guard for create / join (UX + early refusal). The AUTHORITATIVE exclusion is the
   * atomic start trigger (`tactics_team_single_start`), which also covers races between rooms.
   */
  private async inOtherMatch(userId: number, now: number, ownCode: string | null): Promise<boolean> {
    const db = this.env.DB;
    const reserved = await db.prepare('SELECT 1 AS ok FROM tactics_match_reservations WHERE user_id=? AND expires_at>? AND room_code<>? LIMIT 1').bind(userId, now, ownCode ? 'team:' + ownCode : '').first();
    if (reserved) return true;
    return !!(await db.prepare('SELECT 1 AS ok FROM tactics_pvp_rooms WHERE (player_a=? OR player_b=?) AND started_at IS NOT NULL AND finished_at IS NULL AND expires_at>? LIMIT 1').bind(userId, userId, now).first());
  }
  /**
   * Reconciles a durable preparation intent left by a partial failure (DO write failed or uncertain
   * after D1 may have reserved). Reads D1, never assumes: the four reservations of THIS generation
   * and an open deadline → rebuild the same generation with the same deadline; otherwise cancel that
   * generation exactly (trigger releases only its reservations). Any error keeps the intent and the
   * alarm retries it. Never touches an ACTIVE match or another generation.
   */
  private async reconcilePendingStart(now: number): Promise<boolean> {
    const r = this.room;
    const p = r?.pendingStart;
    if (!r || !p) return false;
    if (r.game || p.matchId !== r.matchId) { delete r.pendingStart; await this.save(); return true; } // stale intent
    const ids = p.seats.map((s) => s.userId);
    // Exact correspondence: frozen participants == current seats == D1 reservation holders.
    const seatsMatch = p.seats.length === TEAM_SEATS && r.members.every((m, i) => m?.id === p.seats[i]?.userId) && r.mapId === p.mapId;
    if (now < p.deadline && seatsMatch && (await this.exactReservations(p.matchId, ids, now))) {
      r.rulesRelease = CONTENT_RELEASE;
      r.game = createTeamBattle(p.seats.map((s) => s.loadout), crypto.getRandomValues(new Uint32Array(1))[0]!, p.customMap ?? p.mapId, PVP_CONTENT);
      r.expiresAt = p.at + 24 * 3600_000;
      r.startedAt = null;
      r.deadline = null;
      r.preparation = { ...newPreparation(p.matchId, p.at), deadline: p.deadline };
      await this.ctx.storage.put('initial:' + p.matchId, structuredClone(r.game));
      delete r.pendingStart;
      r.version++;
      await this.save();
      this.broadcast();
      return true;
    }
    // Mismatch, missing reservations or deadline passed: cancel exactly this generation (idempotent;
    // never acquires extra reservations to "complete" an inconsistent preparation).
    await this.cancelGenerationInD1(p.matchId);
    delete r.pendingStart;
    r.matchId = crypto.randomUUID(); // any late ack/activation of the cancelled generation is ignored
    for (const m of r.members) if (m) m.ready = false;
    r.version++;
    await this.save();
    this.broadcast();
    return true;
  }
  /** Any generation in flight (intent, preparation or match): the lobby composition is frozen. */
  private preparationLocked(): boolean {
    const r = this.room!;
    return !!r.pendingStart || !!r.game || !!r.result || preparationBlocks(r.preparation);
  }
  /** Exact D1 reservation holders of this room + generation, sorted. */
  private async reservedUsers(matchId: string, now: number): Promise<number[]> {
    const { results } = await this.env.DB.prepare('SELECT user_id FROM tactics_match_reservations WHERE room_code=? AND match_id=? AND expires_at>? ORDER BY user_id').bind(this.reservationCode, matchId, now).all<{ user_id: number }>();
    return results.map((x) => x.user_id);
  }
  /** True only when the reservation holders are EXACTLY these participants (not just four rows). */
  private async exactReservations(matchId: string, userIds: number[], now: number): Promise<boolean> {
    const held = await this.reservedUsers(matchId, now);
    const want = [...userIds].sort((a, b) => a - b);
    return held.length === want.length && held.every((u, i) => u === want[i]);
  }
  /** Cancels exactly one generation in D1 (idempotent; the trigger frees only its reservations). */
  private async cancelGenerationInD1(matchId: string) {
    await this.env.DB.prepare('UPDATE tactics_team_rooms SET started_at=NULL WHERE code=? AND match_id IS ? AND started_at IS NOT NULL').bind(this.room!.code, matchId).run();
  }
  /** Releases ONE player's reservation of THIS match generation (never another room/generation). */
  private async releaseSeat(userId: number) {
    const r = this.room!;
    await this.env.DB.prepare('DELETE FROM tactics_match_reservations WHERE user_id=? AND room_code=? AND match_id=?').bind(userId, this.reservationCode, r.matchId).run();
  }
  private async closeLobby(now: number) {
    const r = this.room!;
    r.expiresAt = now;
    r.version++;
    await this.save();
    await this.env.DB.batch([
      // started_at back to NULL (if a crashed start had set it) releases that generation exactly.
      this.env.DB.prepare('UPDATE tactics_team_rooms SET expires_at=?, started_at=NULL WHERE code=?').bind(now, r.code),
      this.env.DB.prepare('DELETE FROM tactics_team_room_members WHERE code=?').bind(r.code),
    ]);
  }
  /** A failed/cancelled preparation returns the four players to the lobby: no result, no reservation leak. */
  private async abortStart(now: number) {
    const r = this.room!;
    // D1 cancellation FIRST (exact generation). If it fails nothing in the room changes and the
    // caller/alarm retries: never a lobby that forgot a generation still holding reservations.
    await this.cancelGenerationInD1(r.matchId);
    if (r.preparation) abortPreparation(r.preparation, now);
    r.game = null;
    r.deadline = null;
    delete r.turnRemainingMs;
    delete r.preparation;
    r.startedAt = null;
    const cancelled = r.matchId;
    r.matchId = crypto.randomUUID();
    r.expiresAt = now + TEAM_LOBBY_MS;
    for (const m of r.members) if (m) m.ready = false;
    r.version++;
    await this.save();
    void cancelled;
    await this.env.DB.prepare('UPDATE tactics_team_rooms SET expires_at=? WHERE code=? AND started_at IS NULL').bind(r.expiresAt, r.code).run();
  }
  private async finish(reason: string, extra: Record<string, unknown> = {}) {
    const r = this.room!;
    if (r.result) return;
    const meta = r.game!.duel!.team!;
    r.result = { winnerTeam: meta.winnerTeam ?? -1, reason, finishedAt: Date.now() };
    r.deadline = null;
    r.version++;
    await this.save(extra);
    await this.ctx.storage.setAlarm(Date.now() + 5000);
    await this.recordResult();
    await this.ctx.storage.deleteAlarm();
  }
  /** History only (0042), idempotent on match_id. Never any reward, RP, XP, Mastery or Story row. */
  private async recordResult() {
    const r = this.room!, result = r.result, game = r.game;
    if (!result || !game) return;
    const db = this.env.DB, meta = game.duel!.team!;
    await db.batch([
      db.prepare('UPDATE tactics_team_rooms SET finished_at=? WHERE code=?').bind(result.finishedAt, r.code),
      db.prepare('INSERT INTO tactics_team_matches (match_id,room_code,map_id,winner_team,reason,rounds,command_count,first_seat,created_at,started_at,finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(match_id) DO NOTHING')
        .bind(r.matchId, r.code, r.mapId, result.winnerTeam, result.reason, game.round, r.commandCount, meta.startSeat, r.createdAt, r.startedAt ?? null, result.finishedAt),
      ...r.members.map((m, seat) => db.prepare('INSERT INTO tactics_team_match_players (match_id,user_id,seat,team,champion,result,final_status,finished_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(match_id,user_id) DO NOTHING')
        .bind(r.matchId, m!.id, seat, teamOf(seat), m!.loadout.heroId, result.winnerTeam === -1 ? 'DRAW' : result.winnerTeam === teamOf(seat) ? 'WIN' : 'LOSS', meta.seats[seat]!.status, result.finishedAt)),
    ]);
  }
  private settleReason(game: GameState): string {
    if (game.outcome?.reason === 'DECK_OUT') return 'DECK_OUT';
    const seats = game.duel!.team!.seats;
    return seats.some((s) => s.status === 'DEFEATED') ? 'CHAMPIONS_DEFEATED' : seats.some((s) => s.status === 'ABANDONED' || s.status === 'DISCONNECTED') ? 'ABANDONED' : 'CHAMPIONS_DEFEATED';
  }
  /** Apply a new authoritative game state (command, timeout, abandon): timers, log, result. */
  private async commit(next: { state: GameState; events: GameEvent[] }, logged: { seat: number; command: Command | { type: 'ABANDON' } | { type: 'CHAIN_TIMEOUT' } }, extra: Record<string, unknown> = {}) {
    const r = this.room!, now = Date.now();
    const hadChain = !!r.game!.duel!.team!.chain;
    const wasActive = r.game!.duel!.team!.seats.map((s) => s.status === 'ACTIVE');
    const prevActive = r.game!.duel!.team!.active;
    r.game = next.state;
    const meta = r.game.duel!.team!;
    if (!hadChain && meta.chain) {
      // The turn clock pauses during the chain and resumes with its remaining time afterwards.
      r.turnRemainingMs = r.deadline !== null ? Math.max(0, r.deadline - now) : (r.offlinePausedTurnMs ?? TEAM_TURN_MS);
      r.deadline = null;
      delete r.offlinePausedTurnMs;
    } else if (hadChain && !meta.chain) {
      r.deadline = now + (meta.active === prevActive ? (r.turnRemainingMs ?? TEAM_TURN_MS) : TEAM_TURN_MS);
      delete r.turnRemainingMs;
    } else if (!meta.chain && meta.active !== prevActive) { r.deadline = now + TEAM_TURN_MS; delete r.offlinePausedTurnMs; }
    r.version++;
    r.commandCount++;
    const writes = { ['command:' + r.matchId + ':' + String(r.commandCount).padStart(8, '0')]: { ...logged, version: r.version }, ...extra };
    if (r.game.outcome) await this.finish(this.settleReason(r.game), writes);
    else {
      await this.save(writes);
      // Individual elimination (defeat, deck-out, abandon, exhausted disconnection): only THAT
      // player's reservation of THIS generation is released; partners stay reserved. On failure the
      // finish trigger releases it later (never a wrong release).
      for (const [seat, active] of wasActive.entries())
        if (active && meta.seats[seat]!.status !== 'ACTIVE') await this.releaseSeat(r.members[seat]!.id).catch(() => {});
    }
    this.broadcast(next.events);
  }

  fetch(request: Request): Promise<Response> {
    return this.serial(async () => {
      const path = new URL(request.url).pathname;
      if (path === '/socket') return this.socket(request);
      if (admissionsClosed(this.env) && ['/create', '/join', '/ready', '/seat', '/map'].includes(path) && !(path === '/join' && this.room && this.seatOf(Number(request.headers.get('X-Team-User'))) >= 0))
        return fail(503, 'CONTENT_DRAINING', 'Las partidas activas continúan; no se inician nuevas.');
      const id = Number(request.headers.get('X-Team-User'));
      if (!Number.isSafeInteger(id) || id <= 0) return fail(401, 'UNAUTHORIZED', 'No autorizado.');
      const body = (await request.json()) as Record<string, unknown>, now = Date.now();
      const name = decodeURIComponent(request.headers.get('X-Team-Name') ?? '');
      const member = (): TeamMember => ({
        id, name, loadout: body.loadout as Loadout, ready: false, offlineAt: now,
        avatarId: (body.avatarId as string | null) ?? null, frameId: (body.frameId as string | null) ?? null, titleId: (body.titleId as string | null) ?? null,
      });
      if (path === '/create') {
        if (this.room) {
          // Idempotent retry of the same admission (lost response): the host's own open lobby.
          const own = this.room.host === id && !this.room.game && !this.room.result && this.room.expiresAt > now && this.seatOf(id) >= 0;
          return own ? json(this.view(this.seatOf(id))) : fail(409, 'ROOM_EXISTS', 'Reintenta: código en uso.');
        }
        if (await this.inOtherMatch(id, now, null)) return fail(409, 'IN_MATCH', 'Termina tu partida en curso antes de abrir otra sala.');
        const custom = body.customMapDef as RoomCustomMap | undefined;
        this.room = {
          code: String(body.code), matchId: crypto.randomUUID(), host: id, createdAt: now, expiresAt: now + TEAM_LOBBY_MS, version: 1,
          mapId: custom ? custom.ref : String(body.mapId), ...(custom ? { customMap: custom } : {}),
          members: [member(), null, null, null], game: null, deadline: null, result: null, commandCount: 0, ticket: {},
        };
        if (!(await this.registerRoom(now))) {
          this.room = null;
          return custom
            ? fail(409, 'CUSTOM_MAP_UNAVAILABLE', 'Esa revisión del mapa ya no está disponible o tienes demasiadas salas abiertas.')
            : fail(429, 'TOO_MANY_ROOMS', 'Cierra tus salas por equipos pendientes primero.');
        }
        await this.save();
        return json(this.view(0));
      }
      const r = this.room;
      if (!r || (r.expiresAt <= now && !r.game)) return fail(404, 'ROOM_NOT_FOUND', 'Sala no encontrada o vencida.');
      // Friend invite recovery: the exact room AND map the invite announced, checked here atomically.
      const expected = body.inviteExpect as { mapId?: unknown } | undefined;
      if (expected && expected.mapId !== r.mapId) return fail(409, 'INVITE_MAP_CHANGED', 'La sala ya no usa el mapa de esta invitación.');
      let seat = this.seatOf(id);
      if (path === '/join' && seat < 0) {
        if (this.preparationLocked()) return fail(409, r.game || r.result ? 'ROOM_STARTED' : 'ROOM_PREPARING', r.game || r.result ? 'La batalla ya comenzó.' : 'La sala está preparando el combate; inténtalo en unos segundos.');
        const free = [0, 1, 2, 3].filter((s) => !r.members[s]);
        if (!free.length) return fail(409, 'ROOM_FULL', 'Sala llena.');
        if (await this.inOtherMatch(id, now, r.code)) return fail(409, 'IN_MATCH', 'Termina tu partida en curso antes de entrar en otra sala.');
        // Fill the team with fewer players first (seat order on ties): A1, B1, A2, B2.
        const count = (team: 0 | 1) => r.members.filter((m, i) => m && teamOf(i) === team).length;
        seat = free.sort((a, b) => count(teamOf(a)) - count(teamOf(b)) || a - b)[0]!;
        r.members[seat] = member();
        for (const m of r.members) if (m) m.ready = false;
        r.version++;
        await this.env.DB.prepare('INSERT INTO tactics_team_room_members (code,user_id,joined_at) VALUES (?,?,?) ON CONFLICT DO NOTHING').bind(r.code, id, now).run();
        await this.save();
        this.broadcast();
      }
      if (seat < 0) return fail(403, 'NOT_A_MEMBER', 'No perteneces a esta sala.');
      if (path === '/join' || path === '/state') return json(this.view(seat));
      if (path === '/connect') {
        const sid = request.headers.get('X-Team-Session');
        if (!sid) return json({ error: SESSION_BINDING_RETRY }, 503);
        const ticket = secret();
        r.ticket = Object.fromEntries(Object.entries(r.ticket).filter(([, v]) => v.expires > now));
        r.ticket[ticket] = { seat, userId: id, expires: now + 30_000, sid };
        await this.save();
        return json({ ticket, code: r.code, seat });
      }
      if (path === '/seat') {
        // Team organisation (lobby only): move yourself to a free seat, or (host) swap two seats.
        if (this.preparationLocked()) return fail(409, 'SEATS_LOCKED', 'Los equipos ya no se pueden cambiar.');
        const to = Number(body.seat), from = body.from === undefined ? seat : Number(body.from);
        if (![to, from].every((s) => Number.isInteger(s) && s >= 0 && s < TEAM_SEATS)) return fail(400, 'BAD_SEAT', 'Posición inválida.');
        if (from !== seat && id !== r.host) return fail(403, 'HOST_ONLY', 'Solo el anfitrión reorganiza a otros jugadores.');
        if (!r.members[from]) return fail(409, 'SEAT_EMPTY', 'Esa posición está vacía.');
        if (r.members[to] && id !== r.host) return fail(409, 'SEAT_TAKEN', 'Esa posición ya está ocupada.');
        if (to !== from) {
          [r.members[to], r.members[from]] = [r.members[from]!, r.members[to] ?? null];
          // Their sockets are bound to the old seat and get closed; they reconnect on the new one.
          for (const s of [to, from]) if (r.members[s]) r.members[s]!.offlineAt = now;
          for (const m of r.members) if (m) m.ready = false;
          r.version++;
          await this.save();
          this.broadcast();
        }
        return json(this.view(this.seatOf(id)));
      }
      if (path === '/map') {
        if (id !== r.host || this.preparationLocked()) return fail(409, 'MAP_LOCKED', 'El mapa ya no se puede cambiar.');
        const custom = body.customMapDef as RoomCustomMap | undefined;
        const next = custom ? custom.ref : String(body.mapId);
        if (next !== r.mapId) {
          const ref = custom ? parseCustomMapRef(custom.ref) : null;
          if (custom && ref) {
            await this.env.DB.prepare(`UPDATE tactics_team_rooms SET map_ref=? WHERE code=? AND ${RESERVABLE_REVISION}`).bind(custom.ref, r.code, ref.mapId, ref.revision).run();
            const held = await this.env.DB.prepare('SELECT map_ref FROM tactics_team_rooms WHERE code=?').bind(r.code).first<{ map_ref: string | null }>();
            if (held?.map_ref !== custom.ref) return fail(409, 'CUSTOM_MAP_UNAVAILABLE', 'Esa revisión del mapa ya no está disponible. Vuelve a elegir el mapa.');
          } else if (r.customMap) await this.env.DB.prepare('UPDATE tactics_team_rooms SET map_ref=NULL WHERE code=?').bind(r.code).run();
          r.mapId = next;
          if (custom) r.customMap = custom; else delete r.customMap;
          for (const m of r.members) if (m) m.ready = false;
          r.version++;
          await this.save();
          this.broadcast();
        }
        return json(this.view(seat));
      }
      if (path === '/loadout' || path === '/ready') {
        if (path === '/ready' && request.headers.get('X-Team-Readiness') !== READINESS_PROTOCOL) return fail(409, 'CLIENT_UPDATE_REQUIRED', 'Recarga el juego para preparar el combate.');
        // An unfinished start: «Listo» reconciles it (never replaces it); any loadout change is refused.
        if (r.pendingStart && !r.game) {
          if (path === '/ready') { await this.reconcilePendingStart(now); return json(this.view(seat)); }
          return fail(409, 'ROOM_PREPARING', 'La sala está preparando el combate; no se puede cambiar el campeón ni el mazo.');
        }
        if (this.preparationLocked()) return fail(409, 'ROOM_STARTED', 'La batalla ya comenzó.');
        // «Listo» names the exact map (custom revision included) the player reviewed.
        if (path === '/ready' && body.mapRef !== r.mapId) return fail(409, 'MAP_CHANGED', 'El mapa de la sala cambió. Revísalo y confirma de nuevo.');
        const me = r.members[seat]!;
        const loadout = body.loadout as Loadout;
        me.avatarId = (body.avatarId as string | null) ?? null;
        me.frameId = (body.frameId as string | null) ?? null;
        me.titleId = (body.titleId as string | null) ?? null;
        if (JSON.stringify(me.loadout) !== JSON.stringify(loadout)) {
          me.loadout = loadout;
          for (const m of r.members) if (m) m.ready = false;
        }
        me.clientRelease = request.headers.get('X-Team-Client-Release') ?? undefined;
        me.ready = path === '/ready';
        r.version++;
        if (r.members.every((m) => m && m.ready && m.offlineAt === null)) {
          if (this.env.RELEASE2_CLIENT_REQUIRED === '1' && !r.members.every((m) => m!.clientRelease === CONTENT_RELEASE)) {
            for (const m of r.members) if (m!.clientRelease !== CONTENT_RELEASE) m!.ready = false;
            await this.save();
            this.broadcast();
            return fail(409, 'CLIENT_UPDATE_REQUIRED', 'Los cuatro jugadores deben recargar el juego y confirmar Listo.');
          }
          // Atomic cross-mode admission FIRST: the start trigger reserves the four players or aborts
          // with IN_MATCH (nobody admitted, nothing changed in this room but the cleared «Listo»).
          // A pending intent of this room is reconciled, never replaced (its deadline never restarts).
          if (r.pendingStart) { await this.reconcilePendingStart(now); return json(this.view(seat)); }
          const expiresAt = now + 24 * 3600_000;
          // 1. Durable intent + alarm FIRST: if this write fails nothing has been reserved yet.
          r.pendingStart = {
            matchId: r.matchId, at: now, deadline: now + PREPARATION_TIMEOUT_MS,
            seats: r.members.map((m) => ({ userId: m!.id, loadout: structuredClone(m!.loadout) })),
            mapId: r.mapId, ...(r.customMap ? { customMap: structuredClone(r.customMap) } : {}),
          };
          await this.save();
          // 2. Atomic reservation in D1 (its outcome is re-read on reconciliation, never assumed).
          try {
            await this.env.DB.prepare('UPDATE tactics_team_rooms SET expires_at=?, started_at=?, match_id=? WHERE code=? AND started_at IS NULL').bind(expiresAt, now, r.matchId, r.code).run();
          } catch (e) {
            if (!(e instanceof Error && /IN_MATCH/.test(e.message))) throw e;
            delete r.pendingStart; // refused atomically: nothing was reserved for this generation
            for (const m of r.members) if (m) m.ready = false;
            r.version++;
            await this.save();
            this.broadcast();
            return fail(409, 'IN_MATCH', 'Un jugador ya está en otra partida. Nadie quedó admitido; confirmad «Listo» de nuevo cuando esté libre.');
          }
          if (!(await this.exactReservations(r.matchId, r.pendingStart.seats.map((s) => s.userId), now))) {
            // Started by an earlier attempt whose reservations no longer match this generation.
            for (const m of r.members) if (m) m.ready = false;
            // The room row carries an older generation's start (crash before the DO saved it): undo
            // it; the release trigger frees exactly that generation (OLD.match_id). No live DO state
            // references it: this room is still in its lobby.
            await this.env.DB.prepare('UPDATE tactics_team_rooms SET started_at=NULL WHERE code=? AND started_at IS NOT NULL').bind(r.code).run();
            delete r.pendingStart;
            r.version++;
            await this.save();
            this.broadcast();
            return fail(409, 'ADMISSION_RETRY', 'No se pudo confirmar la reserva de los cuatro jugadores. Confirmad «Listo» de nuevo.');
          }
          r.rulesRelease = CONTENT_RELEASE;
          const frozen = r.pendingStart;
          r.game = createTeamBattle(frozen.seats.map((s) => s.loadout), crypto.getRandomValues(new Uint32Array(1))[0]!, frozen.customMap ?? frozen.mapId, PVP_CONTENT);
          r.expiresAt = expiresAt;
          r.startedAt = null;
          r.deadline = null;
          // 3. Persist the preparation (same generation, same absolute deadline); the intent is cleared
          // in that same save. A failure here leaves the intent for the alarm to reconcile.
          r.preparation = { ...newPreparation(r.matchId, now), deadline: r.pendingStart.deadline };
          await this.ctx.storage.put('initial:' + r.matchId, structuredClone(r.game));
          delete r.pendingStart;
        }
        await this.save();
        this.broadcast();
        return json(this.view(seat));
      }
      if (path === '/leave') {
        // Leaving during an unfinished start / preparation cancels that generation FIRST (D1 exact);
        // if the cancellation cannot complete, the lobby is not touched and the player is told.
        try {
          if (r.pendingStart && !r.game) {
            await this.cancelGenerationInD1(r.pendingStart.matchId);
            delete r.pendingStart;
            r.matchId = crypto.randomUUID();
            for (const m of r.members) if (m) m.ready = false;
            r.version++;
            await this.save();
          }
          if (r.preparation?.phase === 'PREPARING') await this.abortStart(now);
        } catch {
          this.room = (await this.ctx.storage.get<TeamRoom>('room')) ?? r;
          return fail(503, 'PREPARATION_CANCEL_RETRY', 'No se pudo cancelar la preparación en curso. Reintenta en unos segundos.');
        }
        if (r.game && !r.result) await this.abandon(seat, 'ABANDON');
        else if (!r.game && !r.result) {
          if (id === r.host) await this.closeLobby(now);
          else {
            r.members[seat] = null;
            for (const m of r.members) if (m) m.ready = false;
            r.version++;
            await this.env.DB.prepare('DELETE FROM tactics_team_room_members WHERE code=? AND user_id=?').bind(r.code, id).run();
            await this.save();
          }
          this.broadcast();
        }
        for (const ws of this.ctx.getWebSockets(String(seat))) if (ws.deserializeAttachment().userId === id) ws.close(1000, 'Exit');
        return json({ left: true });
      }
      return fail(404, 'NOT_FOUND', 'Not found');
    });
  }
  private async abandon(seat: number | number[], kind: 'ABANDON' | 'DISCONNECT') {
    const r = this.room!;
    if (!r.game || r.result || preparationBlocks(r.preparation)) return;
    const next = teamSeatLeaves(r.game, seat, kind === 'DISCONNECT' ? 'DISCONNECTED' : 'ABANDONED', PVP_CONTENT);
    if (!next) return;
    await this.commit(next, { seat: Array.isArray(seat) ? seat[0]! : seat, command: { type: 'ABANDON' } }, {});
  }
  private async socket(request: Request): Promise<Response> {
    const r = this.room, url = new URL(request.url), token = url.searchParams.get('ticket') ?? '', t = r?.ticket[token];
    if (!r || !t || t.expires < Date.now() || (r.expiresAt < Date.now() && !r.game)) return json({}, 401);
    if (url.searchParams.get('teamProtocol') !== TEAM_PROTOCOL) return fail(426, 'CLIENT_UPDATE_REQUIRED', 'Recarga el juego.');
    if (r.members[t.seat]?.id !== t.userId) { delete r.ticket[token]; await this.save(); return json({}, 401); }
    if (r.game && r.rulesRelease && !supportsRoomRelease(url.searchParams.get('clientRelease') ?? undefined, r.rulesRelease)) return fail(426, 'CLIENT_UPDATE_REQUIRED', 'Recarga para recuperar esta partida.');
    // Reconnection window: an expired seat already left the battle (its partner continued).
    const status = r.game?.duel?.team?.seats[t.seat]?.status;
    if (status && status !== 'ACTIVE' && !r.result) { /* spectating its own finished seat is allowed: view only */ }
    delete r.ticket[token];
    const pair = new (globalThis as unknown as { WebSocketPair: new () => { 0: Socket; 1: Socket } }).WebSocketPair();
    const ws = pair[1];
    this.ctx.acceptWebSocket(ws, [String(t.seat)]);
    ws.serializeAttachment({ seat: t.seat, userId: t.userId, sid: t.sid, sessionCheckedAt: t.expires - 30_000, clientRelease: url.searchParams.get('clientRelease') ?? undefined });
    await this.reconnectSeat(t.seat);
    this.broadcast();
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
  }
  webSocketMessage(ws: Socket, message: string | ArrayBuffer): Promise<void> {
    return this.serial(async () => {
      const a = ws.deserializeAttachment(), r = this.room;
      if (!a.sid) { try { ws.close(SESSION_RENEW_CLOSE, 'SESSION_RENEW_REQUIRED'); } catch { /* closed */ } return; }
      if (!r || r.members[a.seat]?.id !== a.userId) { try { ws.close(1000, 'SEAT_CHANGED'); } catch { /* closed */ } return; }
      // SEC-002: every protected message re-checks its session before anything is applied.
      const checkedNow = Date.now(), protectedMessage = !isHeartbeat(message);
      if (protectedMessage || recheckDue(a.sessionCheckedAt, checkedNow)) {
        const check = await checkSession(this.env.DB, a.sid, checkedNow);
        if (check === 'REVOKED') { ws.close(SESSION_REVOKED_CLOSE, 'SESSION_REVOKED'); return; }
        if (check === 'VALID') ws.serializeAttachment({ ...a, sessionCheckedAt: checkedNow });
        else if (protectedMessage) { try { ws.send(JSON.stringify({ type: 'error', code: 'SESSION_CHECK_UNAVAILABLE', message: 'Reintenta en un momento.' })); } catch { /* closed */ } return; }
      }
      const seat = a.seat;
      try {
        if (typeof message !== 'string' || message.length > 4096) throw Error('BAD_COMMAND');
        const action = JSON.parse(message) as { type?: string; id?: unknown; version?: unknown; command?: unknown; protocol?: unknown; matchId?: unknown };
        if (action.type === 'resync') { ws.send(JSON.stringify({ type: 'snapshot', ...this.view(seat) })); return; }
        if (action.type === 'ping') { ws.send(JSON.stringify({ type: 'pong', version: r.version })); return; }
        if (action.type === 'battle-ready') {
          const p = r.preparation;
          if (!p || action.protocol !== READINESS_PROTOCOL || action.matchId !== r.matchId) { ws.send(JSON.stringify({ type: 'snapshot', ...this.view(seat) })); return; }
          if (r.members.some((m) => m!.offlineAt !== null)) { ws.send(JSON.stringify({ type: 'snapshot', ...this.view(seat) })); return; }
          const outcome = acknowledgePreparation(p, action.matchId, seat, [0, 1, 2, 3], Date.now());
          if (outcome === 'expired') { await this.abortStart(Date.now()); this.broadcast(); return; }
          if (outcome === 'started') {
            // Authoritative check at activation: the four reservations of THIS generation still hold.
            // Exact participants == reservation holders of THIS generation (not a count).
            if (!(await this.exactReservations(r.matchId, r.members.map((m) => m!.id), Date.now()))) { await this.abortStart(Date.now()); this.broadcast(); return; }
            r.startedAt = p.activeAt!;
            r.deadline = r.startedAt + TEAM_TURN_MS;
            await this.env.DB.prepare('UPDATE tactics_team_rooms SET started_at=? WHERE code=?').bind(r.startedAt, r.code).run();
          }
          if (outcome === 'started' || outcome === 'waiting') { r.version++; await this.save(); this.broadcast(); }
          else ws.send(JSON.stringify({ type: 'snapshot', ...this.view(seat) }));
          return;
        }
        if (action.type === 'surrender') {
          if (r.preparation?.phase === 'PREPARING') { await this.abortStart(Date.now()); this.broadcast(); return; }
          await this.abandon(seat, 'ABANDON');
          return;
        }
        const duplicate = await this.applyCommand(seat, action as { id: string; version: number; command: Command });
        ws.send(JSON.stringify(duplicate ? { type: 'snapshot', ack: action.id, ...this.view(seat) } : { type: 'ack', id: action.id, version: this.room!.version }));
      } catch (e) {
        this.room = (await this.ctx.storage.get<TeamRoom>('room')) ?? this.room;
        ws.send(JSON.stringify({ type: 'error', message: e instanceof Error ? e.message : 'SERVER_ERROR', version: this.room?.version }));
      }
    });
  }
  /** Validated, idempotent (per seat + action id), version-checked command of ONE seat. */
  private async applyCommand(seat: number, action: { id: string; version: number; command: Command }): Promise<boolean> {
    const r = this.room!;
    if (!r.game || r.result) throw Error('BATTLE_OVER');
    if (preparationBlocks(r.preparation)) throw Error('BATTLE_PREPARING');
    if (typeof action.id !== 'string' || !action.id.length || action.id.length > 80) throw Error('BAD_ACTION_ID');
    const key = 'action:' + r.matchId + ':' + seat + ':' + action.id, payload = JSON.stringify(action.command);
    const accepted = await this.ctx.storage.get<{ payload: string }>(key);
    if (accepted) { if (accepted.payload !== payload) throw Error('ACTION_ID_REUSED'); return true; }
    if (action.version !== r.version) throw Error('STALE_VERSION');
    const meta = r.game.duel!.team!;
    const living = r.members.filter((_m, i) => meta.seats[i]!.status === 'ACTIVE');
    // Turn actions wait for every living player (1v1 reconnection policy). A chain answer does
    // not: its window has its own absolute deadline, so a disconnection (e.g. the caster's
    // teammate) can never silence the other team.
    const chainAnswer = !!meta.chain && (action.command as { type?: unknown })?.type === 'SILENCE_RESPONSE';
    if (!chainAnswer && living.some((m) => m!.offlineAt !== null)) throw Error('PLAYER_DISCONNECTED');
    if (!meta.chain && r.deadline !== null && r.deadline <= Date.now()) { await this.ctx.storage.setAlarm(Date.now()); throw Error('TURN_EXPIRED'); }
    if (!validTeamCommand(action.command)) throw Error('BAD_COMMAND');
    const command = canonicalTeamCommand(action.command);
    const next = applyTeam(r.game, seat, command, PVP_CONTENT, Date.now());
    await this.commit(next, { seat, command }, { [key]: { seat, payload } });
    return false;
  }
  webSocketClose(ws: Socket): Promise<void> {
    return this.serial(async () => {
      const r = this.room;
      if (!r) return;
      const a = ws.deserializeAttachment();
      if (r.members[a.seat]?.id !== a.userId) return;
      // A stale/duplicate close never restarts a disconnection already being counted.
      if (!this.ctx.getWebSockets(String(a.seat)).some((s) => s !== ws) && r.members[a.seat]!.offlineAt === null) {
        r.members[a.seat]!.offlineAt = Date.now();
        if (r.preparation?.phase === 'PREPARING') r.preparation.readySeats = r.preparation.readySeats.filter((s) => s !== a.seat);
        r.version++;
        await this.save();
        this.broadcast();
      }
    });
  }
  webSocketError(ws: Socket): Promise<void> {
    ws.close(1011, 'Connection error');
    return this.webSocketClose(ws);
  }
  alarm(): Promise<void> {
    return this.serial(async () => {
      const r = this.room;
      if (!r) return;
      if (r.result) { await this.recordResult(); await this.ctx.storage.deleteAlarm(); return; }
      const now = Date.now();
      if (r.pendingStart && (await this.reconcilePendingStart(now))) return;
      if (r.preparation?.phase === 'PREPARING') {
        if (now >= r.preparation.deadline) { await this.abortStart(now); this.broadcast(); } else await this.save();
        return;
      }
      if (!r.game) {
        if (r.expiresAt <= now) { await this.closeLobby(now); for (const s of this.ctx.getWebSockets()) s.close(1000, 'Room expired'); }
        else await this.save();
        return;
      }
      const meta = r.game.duel!.team!;
      // 1. Chain window deadline (absolute; never extended by reconnects or passes).
      const chained = expireTeamChain(r.game, PVP_CONTENT, now);
      if (chained) { await this.commit(chained, { seat: meta.active, command: { type: 'CHAIN_TIMEOUT' } }); return; }
      // 2. Reconnection window expired → that seat abandons; its partner keeps playing.
      // Each seat's own window (min(60 s, budget left)); simultaneous expiries leave together.
      const expired = r.members.flatMap((_m, i) => { const d = this.reconnectDeadline(i); return d !== null && d <= now ? [i] : []; });
      if (expired.length) { await this.abandon(expired, 'DISCONNECT'); return; }
      if (r.expiresAt <= now) { meta.winnerTeam = -1; r.game.outcome = { result: 'DRAW', reason: 'ROUND_LIMIT_REACHED' }; await this.finish('MATCH_EXPIRED'); this.broadcast(); return; }
      // 3. Turn timer: the server ends the active seat's turn (deterministic fallback discard).
      if (!meta.chain && r.deadline !== null && r.deadline <= now) {
        const living = r.members.filter((_m, i) => meta.seats[i]!.status === 'ACTIVE');
        if (living.every((m) => m!.offlineAt === null)) {
          const pending = r.game.player.pendingCardChoice, discard = fallbackDiscardUid(r.game);
          const command: Command = pending
            ? { type: 'RESOLVE_CARD_CHOICE', choiceUid: pending.allowKeep ? null : pending.options[0]!.uid }
            : discard ? { type: 'END_TURN', discardUid: discard } : { type: 'END_TURN' };
          const next = applyTeam(r.game, meta.active, command, PVP_CONTENT, now);
          if (command.type === 'RESOLVE_CARD_CHOICE') r.deadline = now;
          await this.commit(next, { seat: meta.active, command });
          return;
        }
        // Someone is offline: save() freezes the remaining turn time (no extension).
      }
      await this.save();
    });
  }
}

/** 1v1 shape validation plus the 2v2-only `rivalId` (a champion id, re-checked by the engine). */
export function validTeamCommand(c: unknown): c is Command {
  if (!validCommand(c)) return false;
  const v = c as Record<string, unknown>;
  if (v.rivalId === undefined) return true;
  return (v.type === 'PLAY_CARD' || v.type === 'SEARCH_SUMMON') && typeof v.rivalId === 'string' && /^champion-[ab][12]$/.test(v.rivalId);
}
function canonicalTeamCommand(c: Command): Command {
  // Rebuild: only known fields survive (forged extra fields never reach the engine).
  switch (c.type) {
    case 'PLAY_CARD': return { type: 'PLAY_CARD', cardUid: c.cardUid, target: c.target ? { x: c.target.x, y: c.target.y } : null, ...(c.secondary ? { secondary: { x: c.secondary.x, y: c.secondary.y } } : {}), ...(c.wallOrientation ? { wallOrientation: c.wallOrientation } : {}), ...(c.sacrificeHp !== undefined ? { sacrificeHp: c.sacrificeHp } : {}), ...(c.rivalId ? { rivalId: c.rivalId } : {}) };
    case 'SEARCH_SUMMON': return { type: 'SEARCH_SUMMON', cardUid: c.cardUid, choiceUid: c.choiceUid, ...(c.rivalId ? { rivalId: c.rivalId } : {}) };
    case 'SILENCE_RESPONSE': return c.pass ? { type: c.type, windowId: c.windowId, pass: true } : { type: c.type, windowId: c.windowId, pass: false, sealUid: c.sealUid, discardUid: c.discardUid };
    case 'END_TURN': return c.discardUid === undefined ? { type: 'END_TURN' } : { type: 'END_TURN', discardUid: c.discardUid };
    case 'MOVE_UNIT': return { type: 'MOVE_UNIT', unitId: c.unitId, to: { x: c.to.x, y: c.to.y } };
    case 'RESOLVE_CARD_CHOICE': return { type: c.type, choiceUid: c.choiceUid };
    case 'LEGENDARY_STEP': return { type: c.type, to: { x: c.to.x, y: c.to.y } };
    case 'REDEMPTION_SUPPORT': return { type: c.type, unitId: c.unitId, targetId: c.targetId, action: c.action };
    case 'COMMIT_RITUAL_PIECE': case 'RELEASE_RITUAL_PIECE': return { type: c.type, cardUid: c.cardUid };
    case 'ACTIVATE_RITUAL': return { type: c.type, ritualId: c.ritualId, target: c.target ? { x: c.target.x, y: c.target.y } : null };
    default: throw Error('BAD_COMMAND');
  }
}
export const TEAM_MAP_IDS = TEAM_MAPS.map((m) => m.id);
