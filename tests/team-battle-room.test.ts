/* eslint-disable @typescript-eslint/no-explicit-any -- JSON views are asserted structurally. */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONTENT, createProfile } from '../src/game';
import { validateLoadout } from '../src/game/pvp/duel';
import { fallbackDiscardUid } from '../src/game/domain/cards/hand-limit';
import { competitiveFixture } from './support/competitive-profile';
import { TeamMatchRoom, teamRoute, validTeamCommand, TEAM_PROTOCOL, type TeamRoom } from '../server/src/teamBattle';
import { customMapRoute } from '../server/src/customMaps';
import type { Env } from '../server/src/db';
import { addAccount, memoryD1, verifiedSession } from './support/d1';
import { blankCustomMap, serializeCustomMap, type CustomMapBody } from '../src/game/maps/custom-map';
import { READINESS_PROTOCOL } from '../src/protocol/battleReadiness';
import { bankOfSeat } from '../src/game/domain/team/team-state';
import { TEAM_CHAIN_LINK_MS } from '../src/game/team/team-battle';

const profile = createProfile(DEFAULT_CONTENT);
for (const hero of ['mage', 'summoner']) {
  const p = competitiveFixture(hero).profile;
  profile.heroes[hero] = p.heroes[hero]!;
  profile.heroes[hero]!.activeDeckId = 'competitive';
}
const MAGE = validateLoadout(profile, 'mage');
const SUMMONER = validateLoadout(profile, 'summoner');

class FakeSocket {
  messages: string[] = [];
  closed = false;
  closeCode?: number;
  constructor(public seat: number, public userId: number, public sid: string) {}
  deserializeAttachment() { return { seat: this.seat, userId: this.userId, sid: this.sid }; }
  serializeAttachment() {}
  send(s: string) { this.messages.push(s); }
  close(code?: number) { this.closed = true; this.closeCode = code; }
  last() { return JSON.parse(this.messages.filter((m) => JSON.parse(m).type === 'snapshot').at(-1)!); }
}

type Db = ReturnType<typeof memoryD1>;
let db: Db;
beforeEach(() => {
  vi.useRealTimers();
  db = memoryD1({ legacyProfiles: true });
  for (const f of ['0004_pvp.sql', '0005_pvp_dominion.sql', '0006_pvp_maps.sql', '0009_tactics_social.sql', '0010_pvp_room_started.sql', '0019_tactics_pvp_history.sql', '0030_tactics_ranked_bots.sql', '0041_tactics_custom_maps.sql', '0042_tactics_team_battles.sql'])
    db.sql.exec(readFileSync(new URL(`../server/migrations/${f}`, import.meta.url), 'utf8'));
  for (const n of ['seat_one', 'seat_two', 'seat_three', 'seat_four', 'seat_five']) addAccount(db, n);
});

function teamHarness(env: Record<string, unknown> = {}, code = 'TBCDEFGH') {
  const data = new Map<string, unknown>(), sockets: FakeSocket[] = [];
  const alarms: number[] = [];
  /** Fault injection for recovery tests: the next setAlarm / put of a matching key throws once. */
  const faults: { alarm?: boolean; putKey?: string } = {};
  let init = Promise.resolve();
  const ctx = {
    storage: {
      get: async <T>(k: string) => structuredClone(data.get(k)) as T | undefined,
      put: async (k: string, v: unknown) => { if (faults.putKey && k.startsWith(faults.putKey)) { delete faults.putKey; throw Error('INJECTED_PUT_FAILURE'); } data.set(k, structuredClone(v)); },
      setAlarm: async (t: number) => { if (faults.alarm) { faults.alarm = false; throw Error('INJECTED_ALARM_FAILURE'); } alarms.push(t); },
      deleteAlarm: async () => {},
    },
    blockConcurrencyWhile: <T>(fn: () => Promise<T>) => { const p = fn(); init = p.then(() => {}); return p; },
    acceptWebSocket: () => {},
    getWebSockets: (tag?: string) => sockets.filter((s) => !s.closed && (tag === undefined || s.seat === Number(tag))),
  };
  const make = () => new TeamMatchRoom(ctx as unknown as ConstructorParameters<typeof TeamMatchRoom>[0], { DB: db, ...env } as Env);
  let live = make();
  async function call(path: string, user: number, body: Record<string, unknown> = {}) {
    await init;
    const res = await live.fetch(new Request('https://team-room/' + path, {
      method: 'POST',
      headers: { 'X-Team-User': String(user), 'X-Team-Name': 'QA' + user, 'X-Team-Readiness': READINESS_PROTOCOL, 'X-Team-Session': 'sid-' + user },
      body: JSON.stringify({ code, mapId: 'team_courtyard', loadout: user % 2 ? MAGE : SUMMONER, ...body }),
    }));
    return { status: res.status, body: (await res.json()) as any };
  }
  const room = () => data.get('room') as TeamRoom;
  const setRoom = (mut: (r: TeamRoom) => void) => { const r = room(); mut(r); data.set('room', r); live = make(); };
  /** One verified socket per member, all marked online (as after real /socket upgrades). */
  const connect = () => {
    sockets.splice(0);
    setRoom((r) => r.members.forEach((m, seat) => { if (m) { m.offlineAt = null; sockets.push(new FakeSocket(seat, m.id, verifiedSession(db, `team-${m.id}-${seat}`))); } }));
  };
  const send = (seat: number, msg: unknown) => live.webSocketMessage(sockets.find((s) => s.seat === seat && !s.closed) as never, JSON.stringify(msg));
  const command = (seat: number, cmd: unknown) => send(seat, { id: crypto.randomUUID(), version: room().version, command: cmd });
  const lastError = (seat: number) => sockets.find((s) => s.seat === seat)!.messages.map((m) => JSON.parse(m)).filter((m) => m.type === 'error').at(-1)?.message;
  async function fullLobby() {
    expect((await call('create', 1)).status).toBe(200);
    for (const u of [2, 3, 4]) expect((await call('join', u)).status).toBe(200);
    connect();
  }
  async function start() {
    await fullLobby();
    for (const u of [1, 2, 3, 4]) expect((await call('ready', u, { mapRef: 'team_courtyard' })).status).toBe(200);
    for (const seat of [0, 1, 2, 3]) await send(seat, { type: 'battle-ready', protocol: READINESS_PROTOCOL, matchId: room().matchId });
  }
  const restart = () => { live = make(); };
  /** Magic Missile needs a mage caster: pass one turn when a summoner starts. */
  async function mageTurn() {
    const g = room().game!, a = g.duel!.team!.active;
    if (room().members[a]!.loadout.heroId !== 'mage') { const d = fallbackDiscardUid(g); await command(a, d ? { type: 'END_TURN', discardUid: d } : { type: 'END_TURN' }); }
    return room().game!.duel!.team!.active;
  }
  /** Same server path a new authenticated socket takes (`/socket` → reconnectSeat). */
  const reconnect = (seat: number) => (live as unknown as { reconnectSeat(seat: number): Promise<void> }).reconnectSeat(seat);
  return { faults, reconnect, mageTurn, call, room, setRoom, connect, send, command, lastError, fullLobby, start, sockets, data, alarms, restart, alarm: () => live.alarm(), close: (seat: number) => live.webSocketClose(sockets.find((s) => s.seat === seat && !s.closed) as never) };
}

describe('TeamMatchRoom lobby', () => {
  it('four authenticated players fill A1, B1, A2, B2; no fifth seat; re-join is idempotent', async () => {
    const h = teamHarness();
    await h.fullLobby();
    expect(h.room().members.map((m) => m?.id)).toEqual([1, 2, 3, 4]);
    expect((await h.call('join', 5)).body.error.code).toBe('ROOM_FULL');
    const again = await h.call('join', 3);
    expect(again.status).toBe(200);
    expect(again.body.seat).toBe(2);
    expect(h.room().members.filter(Boolean)).toHaveLength(4);
    const rows = db.sql.prepare('SELECT user_id FROM tactics_team_room_members ORDER BY user_id').all() as { user_id: number }[];
    expect(rows.map((r) => r.user_id)).toEqual([1, 2, 3, 4]);
  });
  it('team organisation resets «Listo»; only the host moves other players; no expulsion route', async () => {
    const h = teamHarness();
    await h.fullLobby();
    expect((await h.call('ready', 2, { mapRef: 'team_courtyard' })).status).toBe(200);
    expect((await h.call('seat', 2, { from: 0, seat: 1 })).body.error.code).toBe('HOST_ONLY');
    expect((await h.call('seat', 2, { seat: 0 })).body.error.code).toBe('SEAT_TAKEN');
    expect((await h.call('seat', 1, { from: 1, seat: 2 })).status).toBe(200);
    expect(h.room().members.map((m) => m?.id)).toEqual([1, 3, 2, 4]);
    expect(h.room().members.every((m) => !m!.ready)).toBe(true);
    expect((await h.call('kick', 1, { seat: 3 })).status).toBe(404);
  });
  it('map changes reset «Listo»; ready must name the current map; official 1v1 maps are not 2v2 maps', async () => {
    const h = teamHarness();
    await h.fullLobby();
    expect((await h.call('ready', 2, { mapRef: 'team_courtyard' })).status).toBe(200);
    expect((await h.call('map', 2, { mapId: 'team_bridge' })).body.error.code).toBe('MAP_LOCKED');
    expect((await h.call('map', 1, { mapId: 'team_bridge' })).status).toBe(200);
    expect(h.room().members.every((m) => !m!.ready)).toBe(true);
    expect((await h.call('ready', 2, { mapRef: 'team_courtyard' })).body.error.code).toBe('MAP_CHANGED');
  });
  it('starts only with four ready, connected players; actions wait for the 4-client readiness', async () => {
    const h = teamHarness();
    await h.fullLobby();
    h.setRoom((r) => { r.members[3]!.offlineAt = Date.now(); });
    for (const u of [1, 2, 3, 4]) await h.call('ready', u, { mapRef: 'team_courtyard' });
    expect(h.room().game).toBeNull();
    h.connect();
    await h.call('ready', 4, { mapRef: 'team_courtyard' });
    expect(h.room().game).not.toBeNull();
    expect(h.room().preparation!.phase).toBe('PREPARING');
    const active = h.room().game!.duel!.team!.active;
    await h.command(active, { type: 'END_TURN' });
    expect(h.lastError(active)).toBe('BATTLE_PREPARING');
    for (const seat of [0, 1, 2]) await h.send(seat, { type: 'battle-ready', protocol: READINESS_PROTOCOL, matchId: h.room().matchId });
    expect(h.room().preparation!.phase).toBe('PREPARING');
    expect(h.room().deadline).toBeNull();
    await h.send(3, { type: 'battle-ready', protocol: READINESS_PROTOCOL, matchId: h.room().matchId });
    expect(h.room().preparation!.phase).toBe('ACTIVE');
    expect(h.room().deadline).toBeGreaterThan(Date.now());
  });
  it('a failed preparation returns everyone to the lobby: no result, no history, no reservation left', async () => {
    const h = teamHarness();
    await h.fullLobby();
    for (const u of [1, 2, 3, 4]) await h.call('ready', u, { mapRef: 'team_courtyard' });
    h.setRoom((r) => { r.preparation!.deadline = Date.now() - 1; });
    await h.alarm();
    expect(h.room().game).toBeNull();
    expect(h.room().result).toBeNull();
    expect(h.room().members.every((m) => !m!.ready)).toBe(true);
    expect(db.sql.prepare('SELECT count(*) AS n FROM tactics_team_matches').get()).toMatchObject({ n: 0 });
    expect(db.sql.prepare('SELECT started_at FROM tactics_team_rooms').get()).toMatchObject({ started_at: null });
  });
  it('maintenance/drain blocks new admissions but lets members reconnect', async () => {
    const h = teamHarness({ RELEASE2_MAINTENANCE: '1' });
    expect((await h.call('create', 1)).status).toBe(503);
    const open = teamHarness();
    await open.fullLobby();
    const drained = teamHarness({ CONTENT_RELEASE_DRAIN: '1' });
    drained.data.set('room', open.room());
    drained.restart();
    expect((await drained.call('join', 5)).status).toBe(503);
    expect((await drained.call('join', 2)).status).toBe(200);
    expect((await drained.call('ready', 2, { mapRef: 'team_courtyard' })).status).toBe(503);
    expect((await drained.call('connect', 2)).status).toBe(200);
  });
});

describe('TeamMatchRoom match over real socket messages', () => {
  it('each socket receives only its own hand + the teammate hand; enemies get counts', async () => {
    const h = teamHarness();
    await h.start();
    const game = h.room().game!;
    for (const s of h.sockets) {
      const snap = s.last(), wire = JSON.stringify(snap);
      const ally = (s.seat + 2) % 4;
      expect(snap.game.player.hand.map((c: any) => c.uid)).toEqual(bankOfSeat(game, s.seat).hand.map((c) => c.uid));
      expect(snap.game.team.allyHand.map((c: any) => c.uid)).toEqual(bankOfSeat(game, ally).hand.map((c) => c.uid));
      for (const enemy of [0, 1, 2, 3].filter((x) => x % 2 !== s.seat % 2))
        for (const c of [...bankOfSeat(game, enemy).hand, ...bankOfSeat(game, enemy).deck]) expect(wire).not.toContain(`"${c.uid}"`);
      for (const c of [...bankOfSeat(game, s.seat).deck, ...bankOfSeat(game, ally).deck]) expect(wire).not.toContain(`"${c.uid}"`);
      expect(wire).not.toContain('rngState":1');
      expect(snap.rewards).toBe('NONE');
    }
  });
  it('turn authority: only the active seat acts; END_TURN rotates A1 → B1 → A2 → B2; forged rivalId shapes are refused', async () => {
    const h = teamHarness();
    await h.start();
    const start = h.room().game!.duel!.team!.active;
    const wrong = (start + 2) % 4;
    await h.command(wrong, { type: 'END_TURN' });
    expect(h.lastError(wrong)).toBe('NOT_PLAYER_TURN');
    const seen = [start];
    for (let i = 0; i < 4; i++) {
      const g = h.room().game!, a = g.duel!.team!.active, d = fallbackDiscardUid(g);
      await h.command(a, d ? { type: 'END_TURN', discardUid: d } : { type: 'END_TURN' });
      seen.push(h.room().game!.duel!.team!.active);
    }
    expect(seen).toEqual([0, 1, 2, 3, 0].map((x) => (x + start) % 4));
    expect(validTeamCommand({ type: 'PLAY_CARD', cardUid: 'x', target: null, rivalId: 'champion-a3' })).toBe(false);
    expect(validTeamCommand({ type: 'END_TURN', rivalId: 'champion-b1' })).toBe(false);
  });
  it('replayed action ids never apply twice; stale versions are refused', async () => {
    const h = teamHarness();
    await h.start();
    const a = h.room().game!.duel!.team!.active, d = fallbackDiscardUid(h.room().game!);
    const msg = { id: 'turn-1', version: h.room().version, command: d ? { type: 'END_TURN', discardUid: d } : { type: 'END_TURN' } };
    await h.send(a, msg);
    const after = h.room().game!.duel!.turns;
    await h.send(a, msg);
    expect(h.room().game!.duel!.turns).toBe(after);
    const b = h.room().game!.duel!.team!.active;
    await h.send(b, { id: 'stale', version: 1, command: { type: 'END_TURN' } });
    expect(h.lastError(b)).toBe('STALE_VERSION');
  });
  it('a real chain: concurrent answers serialize, the late one pays nothing; the deadline survives a restart; turn clock resumes', async () => {
    const h = teamHarness();
    await h.start();
    const a = await h.mageTurn(), e1 = (a + 1) % 4, e2 = (a + 3) % 4;
    h.setRoom((r) => {
      const g = r.game!;
      const caster = g.units.find((u) => u.id === g.player.heroId)!, target = g.units.find((u) => u.id === g.duel!.team!.seats[e1]!.heroId)!;
      caster.pos = { x: 2, y: 2 }; target.pos = { x: 2, y: 4 };
      for (const s of [0, 1, 2, 3]) bankOfSeat(g, s).energy = 9;
      g.player.hand = [{ uid: 'mm', cardId: 'magic_missile' }, ...g.player.hand.slice(0, 2)];
      bankOfSeat(g, e1).hand = [{ uid: 'seal-1', cardId: 'dark_silence_seal' }, { uid: 'cost-1', cardId: 'fireball' }];
      bankOfSeat(g, e2).hand = [{ uid: 'seal-2', cardId: 'dark_silence_seal' }, { uid: 'cost-2', cardId: 'fireball' }];
      r.deadline = Date.now() + 50_000;
    });
    await h.command(a, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 2, y: 4 } });
    const chain = h.room().game!.duel!.team!.chain!;
    expect(chain.eligible.sort()).toEqual([e1, e2].sort());
    expect(h.room().deadline).toBeNull();
    const window = chain.links[0]!.id, deadline = chain.deadline;
    await h.command(e2, { type: 'SILENCE_RESPONSE', windowId: window, pass: false, sealUid: 'seal-2', discardUid: 'cost-2' });
    await h.command(e1, { type: 'SILENCE_RESPONSE', windowId: window, pass: false, sealUid: 'seal-1', discardUid: 'cost-1' });
    expect(h.lastError(e1)).toBe('INVALID_TARGET');
    expect(bankOfSeat(h.room().game!, e1).hand.map((c) => c.uid)).toEqual(['seal-1', 'cost-1']);
    h.restart();
    const g = h.room().game!;
    expect(g.duel!.team!.chain).toBeUndefined(); // nobody on the caster team could answer → resolved
    void deadline;
    expect(h.room().deadline).toBeGreaterThan(Date.now() + 40_000);
  });
  it('chain timeout via alarm at the absolute deadline', async () => {
    const h = teamHarness();
    await h.start();
    const a = await h.mageTurn(), e1 = (a + 1) % 4;
    h.setRoom((r) => {
      const g = r.game!;
      g.units.find((u) => u.id === g.player.heroId)!.pos = { x: 2, y: 2 };
      g.units.find((u) => u.id === g.duel!.team!.seats[e1]!.heroId)!.pos = { x: 2, y: 4 };
      for (const s of [0, 1, 2, 3]) bankOfSeat(g, s).energy = 9;
      g.player.hand = [{ uid: 'mm', cardId: 'magic_missile' }];
      bankOfSeat(g, e1).hand = [{ uid: 'seal-1', cardId: 'dark_silence_seal' }, { uid: 'cost-1', cardId: 'fireball' }];
    });
    await h.command(a, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 2, y: 4 } });
    const chain = h.room().game!.duel!.team!.chain!;
    expect(chain.deadline - Date.now()).toBeLessThanOrEqual(TEAM_CHAIN_LINK_MS);
    await h.alarm();
    expect(h.room().game!.duel!.team!.chain).toBeDefined();
    h.setRoom((r) => { r.game!.duel!.team!.chain!.deadline = Date.now() - 1; });
    await h.alarm();
    expect(h.room().game!.duel!.team!.chain).toBeUndefined();
  });
  it('disconnect: actions wait; after 60 s that seat abandons and its partner continues 1v2', async () => {
    const h = teamHarness();
    await h.start();
    const a = h.room().game!.duel!.team!.active, gone = (a + 1) % 4;
    await h.close(gone);
    expect(h.room().members[gone]!.offlineAt).not.toBeNull();
    await h.command(a, { type: 'END_TURN' });
    expect(h.lastError(a)).toBe('PLAYER_DISCONNECTED');
    h.setRoom((r) => { r.startedAt = Date.now() - 120_000; r.members[gone]!.offlineAt = Date.now() - 61_000; });
    await h.alarm();
    const g = h.room().game!;
    expect(g.duel!.team!.seats[gone]!.status).toBe('DISCONNECTED');
    expect(h.room().result).toBeNull();
    expect(g.units.some((u) => u.id === g.duel!.team!.seats[gone]!.heroId)).toBe(false);
  });
  it('a revoked session socket can never act again', async () => {
    const h = teamHarness();
    await h.start();
    const a = h.room().game!.duel!.team!.active, sock = h.sockets.find((s) => s.seat === a)!;
    db.sql.prepare('DELETE FROM sessions WHERE token_digest = ?').run(sock.sid);
    const turns = h.room().game!.duel!.turns;
    await h.command(a, { type: 'END_TURN' });
    expect(sock.closed).toBe(true);
    expect(h.room().game!.duel!.turns).toBe(turns);
  });
  it('abandons → one authoritative result in the 2v2 history; nothing in 1v1/Ranked history or rewards', async () => {
    const h = teamHarness();
    await h.start();
    await h.call('leave', 2); // B1 abandons: B2 continues alone
    expect(h.room().result).toBeNull();
    expect(h.room().game!.duel!.team!.seats[1]!.status).toBe('ABANDONED');
    await h.call('leave', 4); // B2 abandons: team A wins
    expect(h.room().result).toMatchObject({ winnerTeam: 0, reason: 'ABANDONED' });
    await h.call('leave', 1);
    expect(h.room().result!.winnerTeam).toBe(0);
    const match = db.sql.prepare('SELECT * FROM tactics_team_matches').all() as any[];
    expect(match).toHaveLength(1);
    expect(match[0].map_id).toBe('team_courtyard');
    const players = db.sql.prepare('SELECT user_id, team, result, final_status FROM tactics_team_match_players ORDER BY seat').all() as any[];
    expect(players.map((p) => [p.user_id, p.result, p.final_status])).toEqual([[1, 'WIN', 'ACTIVE'], [2, 'LOSS', 'ABANDONED'], [3, 'WIN', 'ACTIVE'], [4, 'LOSS', 'ABANDONED']]);
    expect(db.sql.prepare('SELECT count(*) AS n FROM tactics_pvp_matches').get()).toMatchObject({ n: 0 });
    expect(db.sql.prepare('SELECT count(*) AS n FROM tactics_pvp_match_players').get()).toMatchObject({ n: 0 });
    // History recording is idempotent (alarm retry).
    await h.alarm();
    expect(db.sql.prepare('SELECT count(*) AS n FROM tactics_team_match_players').get()).toMatchObject({ n: 4 });
  });
});

describe('teamRoute (outer Worker)', () => {
  function namespace() {
    const seen: { path: string; body: any; headers: Headers }[] = [];
    return {
      seen,
      ns: { idFromName: (n: string) => n, get: () => ({ fetch: async (req: Request) => { seen.push({ path: new URL(req.url).pathname, body: await req.json(), headers: req.headers }); return new Response('{}'); } }) },
    };
  }
  const req = (op: string, body: unknown = {}, protocol = TEAM_PROTOCOL) => new Request(`https://t/api/tactics/team/${op}?teamProtocol=${protocol}`, { method: 'POST', body: JSON.stringify(body) });
  async function saved(owner: number, body: CustomMapBody) {
    const res = await customMapRoute(new Request('https://t/api/tactics/maps', { method: 'POST', body: JSON.stringify({ map: JSON.parse(serializeCustomMap(body)) }) }), { DB: db }, { userId: owner });
    return ((await res!.json()) as any).map;
  }
  it('TEAM_BATTLES_ENABLED=0 closes new 2v2 admissions only (history/active/leave keep working)', async () => {
    const { ns, seen } = namespace();
    const env = { DB: db, TEAM_ROOMS: ns, TEAM_BATTLES_ENABLED: '0' } as unknown as Env;
    for (const op of ['create', 'join', 'ready', 'seat', 'map'])
      expect((await teamRoute(req(op, { code: 'TBCDEFGH', mapId: 'team_courtyard' }), env, { userId: 1, username: 'seat_one' })).status).toBe(503);
    expect((await teamRoute(req('leave', { code: 'TBCDEFGH' }), env, { userId: 1, username: 'seat_one' })).status).toBe(200);
    expect(seen.map((x) => x.path)).toEqual(['/leave']);
    const history = await teamRoute(new Request(`https://t/api/tactics/team/history?teamProtocol=${TEAM_PROTOCOL}`), env, { userId: 1, username: 'seat_one' });
    expect(history.status).toBe(200);
  });
  it('private smoke gate: with admissions closed only TEAM_BATTLES_QA_USERS may enter (also via invite accept); QA off closes them too', async () => {
    const { ns, seen } = namespace();
    const env = { DB: db, TEAM_ROOMS: ns, TEAM_BATTLES_ENABLED: '0', TEAM_BATTLES_QA: '1', TEAM_BATTLES_QA_USERS: 'seat_one, seat_two' } as unknown as Env;
    const ok = await teamRoute(req('seat', { code: 'TBCDEFGH', seat: 1 }), env, { userId: 1, username: 'seat_one' });
    expect(ok.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect((await teamRoute(req('seat', { code: 'TBCDEFGH', seat: 1 }), env, { userId: 3, username: 'seat_three' })).status).toBe(503);
    // An invitation accept goes through the same gate (internal call, no protocol param).
    const viaInvite = await teamRoute(new Request('https://internal/api/tactics/team/join', { method: 'POST', body: '{}' }), env, { userId: 3, username: 'seat_three' }, { code: 'TBCDEFGH', inviteExpect: { mapId: 'team_courtyard' } });
    expect(viaInvite.status).toBe(503);
    const active = await teamRoute(new Request(`https://t/api/tactics/team/active?teamProtocol=${TEAM_PROTOCOL}`), env, { userId: 3, username: 'seat_three' });
    expect(((await active.json()) as any).available).toBe(false);
    const qaOff = { ...env, TEAM_BATTLES_QA: '0' } as Env;
    expect((await teamRoute(req('seat', { code: 'TBCDEFGH', seat: 1 }), qaOff, { userId: 1, username: 'seat_one' })).status).toBe(503);
  });
  it('old clients without the team protocol are refused; client-sent loadouts/maps/expectations are discarded', async () => {
    const { ns, seen } = namespace();
    const env = { DB: db, TEAM_ROOMS: ns } as unknown as Env;
    expect((await teamRoute(req('join', { code: 'TBCDEFGH' }, ''), env, { userId: 1, username: 'seat_one' })).status).toBe(426);
    await teamRoute(req('seat', { code: 'TBCDEFGH', seat: 2, loadout: { heroId: 'mage', cards: [] }, inviteExpect: { mapId: 'x' }, customMapDef: { ref: 'x' } }), env, { userId: 1, username: 'seat_one' });
    expect(seen.at(-1)!.body.loadout).toBeUndefined();
    expect(seen.at(-1)!.body.inviteExpect).toBeUndefined();
    expect(seen.at(-1)!.body.customMapDef).toBeUndefined();
  });
  it('custom maps: a 1v1-only map (one spawn per team) is refused for 2v2; a 4-spawn READY map is frozen', async () => {
    const { ns, seen } = namespace();
    const env = { DB: db, TEAM_ROOMS: ns } as unknown as Env;
    const one = await saved(1, blankCustomMap(10, 8));
    const r1 = await teamRoute(req('map', { code: 'TBCDEFGH', customMap: { mapId: one.id, revision: one.revision } }), env, { userId: 1, username: 'seat_one' });
    expect(((await r1.json()) as any).error.code).toBe('CUSTOM_MAP_NOT_2V2');
    const four = blankCustomMap(10, 8);
    four.spawns = { A: [{ x: 2, y: 0 }, { x: 7, y: 0 }], B: [{ x: 7, y: 7 }, { x: 2, y: 7 }] };
    const ok = await saved(1, four);
    expect(ok.status).toBe('READY');
    await teamRoute(req('map', { code: 'TBCDEFGH', customMap: { mapId: ok.id, revision: ok.revision } }), env, { userId: 1, username: 'seat_one' });
    expect(seen.at(-1)!.body.customMapDef.ref).toBe(`custom:${ok.id}@${ok.revision}`);
    expect(seen.at(-1)!.body.customMapDef.map.spawns.A).toHaveLength(2);
  });
  it('a 2v2 room on a custom revision reserves it (atomic) and the frozen spawns are the four seats', async () => {
    const four = blankCustomMap(10, 8);
    four.spawns = { A: [{ x: 2, y: 0 }, { x: 7, y: 0 }], B: [{ x: 7, y: 7 }, { x: 2, y: 7 }] };
    const ok = await saved(1, four);
    const def = { ref: `custom:${ok.id}@${ok.revision}`, name: ok.name, revision: ok.revision, map: four };
    const h = teamHarness();
    expect((await h.call('create', 1, { customMapDef: def })).status).toBe(200);
    expect(db.sql.prepare('SELECT map_ref FROM tactics_team_rooms').get()).toMatchObject({ map_ref: def.ref });
    for (const u of [2, 3, 4]) await h.call('join', u);
    h.connect();
    for (const u of [1, 2, 3, 4]) await h.call('ready', u, { mapRef: def.ref });
    const g = h.room().game!;
    expect(g.mapId).toBe(def.ref);
    expect(g.mapAmbience).toBe(four.ambience);
    const pos = g.duel!.team!.seats.map((s) => g.units.find((u) => u.id === s.heroId)!.pos);
    expect(pos).toEqual([{ x: 2, y: 0 }, { x: 7, y: 7 }, { x: 7, y: 0 }, { x: 2, y: 7 }]);
  });
  it('retention: a revision held by a 2v2 room survives pruning past the latest 20; a free one is pruned', async () => {
    let now = Date.now() + 86_400_000;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const four = blankCustomMap(10, 8);
      four.spawns = { A: [{ x: 2, y: 0 }, { x: 7, y: 0 }], B: [{ x: 7, y: 7 }, { x: 2, y: 7 }] };
      const route = (method: string, path: string, body?: unknown) => customMapRoute(new Request(`https://t/api/tactics/maps${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), { DB: db }, { userId: 1 });
      const created = ((await (await route('POST', '', { map: JSON.parse(serializeCustomMap(four)) }))!.json()) as any).map;
      const def = { ref: `custom:${created.id}@1`, name: created.name, revision: 1, map: four };
      const h = teamHarness();
      expect((await h.call('create', 1, { customMapDef: def })).status).toBe(200);
      // A running 2v2 match (started, not finished) keeps its revision whatever its lobby TTL.
      db.sql.prepare('UPDATE tactics_team_rooms SET started_at = ? WHERE code = ?').run(now, 'TBCDEFGH');
      let base = 1;
      for (let i = 0; i < 22; i++) {
        now += 10 * 60_000 + 1;
        const next = { ...four, description: `v${i}` };
        const res = await route('PUT', `/${created.id}`, { baseRevision: base, map: JSON.parse(serializeCustomMap(next)) });
        base = ((await res!.json()) as any).map.revision;
      }
      const has = (rev: number) => !!db.sql.prepare('SELECT 1 FROM tactics_custom_map_revisions WHERE map_id = ? AND revision = ?').get(created.id, rev);
      expect(has(1)).toBe(true); // reserved by the 2v2 lobby
      expect(has(2)).toBe(false); // unreferenced and older than the latest 20
    } finally {
      spy.mockRestore();
    }
  });
});


describe('TeamMatchRoom disconnections (60 s tolerance kept)', () => {
  it('simultaneous expiry: the last champions of BOTH teams leave together → one draw (no order winner)', async () => {
    const h = teamHarness();
    await h.start();
    await h.call('leave', 3);
    await h.call('leave', 4);
    h.setRoom((r) => { r.startedAt = Date.now() - 120_000; r.members[0]!.offlineAt = Date.now() - 61_000; r.members[1]!.offlineAt = Date.now() - 61_000; });
    await h.alarm();
    expect(h.room().result).toMatchObject({ winnerTeam: -1 });
    expect(h.room().game!.duel!.team!.seats.map((s) => s.status)).toEqual(['DISCONNECTED', 'DISCONNECTED', 'ABANDONED', 'ABANDONED']);
  });
  it('simultaneous expiry of one seat per team: both leave, both partners keep playing 1v1', async () => {
    const h = teamHarness();
    await h.start();
    h.setRoom((r) => { r.startedAt = Date.now() - 120_000; r.members[2]!.offlineAt = Date.now() - 61_000; r.members[3]!.offlineAt = Date.now() - 61_000; });
    await h.alarm();
    const g = h.room().game!;
    expect(g.duel!.team!.seats.map((s) => s.status)).toEqual(['ACTIVE', 'ACTIVE', 'DISCONNECTED', 'DISCONNECTED']);
    expect(h.room().result).toBeNull();
    const a = g.duel!.team!.active;
    expect([0, 1]).toContain(a);
    const d = fallbackDiscardUid(g);
    await h.command(a, d ? { type: 'END_TURN', discardUid: d } : { type: 'END_TURN' });
    expect(h.room().game!.duel!.team!.active).toBe(a === 0 ? 1 : 0);
  });
  it('chain + disconnection: the caster teammate going offline cannot silence the other team; the window keeps its absolute deadline', async () => {
    const h = teamHarness();
    await h.start();
    const a = await h.mageTurn(), e1 = (a + 1) % 4;
    h.setRoom((r) => {
      const g = r.game!;
      g.units.find((u) => u.id === g.player.heroId)!.pos = { x: 2, y: 2 };
      g.units.find((u) => u.id === g.duel!.team!.seats[e1]!.heroId)!.pos = { x: 2, y: 4 };
      for (const s of [0, 1, 2, 3]) bankOfSeat(g, s).energy = 9;
      g.player.hand = [{ uid: 'mm', cardId: 'magic_missile' }];
      bankOfSeat(g, e1).hand = [{ uid: 'seal-1', cardId: 'dark_silence_seal' }, { uid: 'cost-1', cardId: 'fireball' }];
      bankOfSeat(g, (e1 + 2) % 4).hand = [];
    });
    await h.command(a, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 2, y: 4 } });
    const deadline = h.room().game!.duel!.team!.chain!.deadline, window = h.room().game!.duel!.team!.chain!.links[0]!.id;
    await h.close((a + 2) % 4);
    expect(h.room().game!.duel!.team!.chain!.deadline).toBe(deadline);
    await h.command(e1, { type: 'SILENCE_RESPONSE', windowId: window, pass: false, sealUid: 'seal-1', discardUid: 'cost-1' });
    const g = h.room().game!;
    expect(g.duel!.team!.chain).toBeUndefined(); // answered; caster team had nothing → resolved (negated)
    expect(bankOfSeat(g, e1).energy).toBe(7);
    // Turn actions still wait for the offline player (1v1 policy), and the turn clock resumed.
    await h.command(a, { type: 'END_TURN' });
    expect(h.lastError(a)).toBe('PLAYER_DISCONNECTED');
  });
  it('chain + disconnection of the ONLY eligible responder: the window still closes at its deadline (no permanent block)', async () => {
    const h = teamHarness();
    await h.start();
    const a = await h.mageTurn(), e1 = (a + 1) % 4;
    h.setRoom((r) => {
      const g = r.game!;
      g.units.find((u) => u.id === g.player.heroId)!.pos = { x: 2, y: 2 };
      g.units.find((u) => u.id === g.duel!.team!.seats[e1]!.heroId)!.pos = { x: 2, y: 4 };
      for (const s of [0, 1, 2, 3]) bankOfSeat(g, s).energy = 9;
      g.player.hand = [{ uid: 'mm', cardId: 'magic_missile' }];
      bankOfSeat(g, e1).hand = [{ uid: 'seal-1', cardId: 'dark_silence_seal' }, { uid: 'cost-1', cardId: 'fireball' }];
      bankOfSeat(g, (e1 + 2) % 4).hand = [];
    });
    const hp = h.room().game!.units.find((u) => u.id === h.room().game!.duel!.team!.seats[e1]!.heroId)!.hp;
    await h.command(a, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 2, y: 4 } });
    await h.close(e1);
    h.setRoom((r) => { r.game!.duel!.team!.chain!.deadline = Date.now() - 1; });
    await h.alarm();
    const g = h.room().game!;
    expect(g.duel!.team!.chain).toBeUndefined();
    expect(g.units.find((u) => u.id === g.duel!.team!.seats[e1]!.heroId)!.hp).toBe(hp - 2);
    expect(g.duel!.team!.seats[e1]!.status).toBe('ACTIVE'); // still inside its own 60 s
  });
});

describe('TeamMatchRoom disconnection budget (120 s per player, ≤ 60 s per disconnection)', () => {
  let now = 0;
  const tick = (ms: number) => { now += ms; };
  async function started() {
    const h = teamHarness();
    await h.start();
    now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    return h;
  }
  const status = (h: ReturnType<typeof teamHarness>, seat: number) => h.room().game!.duel!.team!.seats[seat]!.status;
  const used = (h: ReturnType<typeof teamHarness>, seat: number) => h.room().members[seat]!.disconnectUsedMs ?? 0;

  it('1-5: full first window, reconnect keeps the consumed time, a reduced window, exhaustion → only that player leaves (1v2)', async () => {
    const h = await started();
    const x = (h.room().game!.duel!.team!.active + 1) % 4;
    await h.close(x);                       // 1st disconnection: window = 60 s
    tick(59_999); await h.alarm();
    expect(status(h, x)).toBe('ACTIVE');
    tick(-19_999); await h.reconnect(x);    // back after 40 s
    expect(used(h, x)).toBe(40_000);
    tick(10_000); await h.close(x);         // 2nd: 80 s left → window still 60 s
    tick(50_000); await h.reconnect(x);
    expect(used(h, x)).toBe(90_000);
    tick(5_000); await h.close(x);          // 3rd: only 30 s left
    tick(29_999); await h.alarm();
    expect(status(h, x)).toBe('ACTIVE');
    tick(1); await h.alarm();
    expect(status(h, x)).toBe('DISCONNECTED');
    expect(h.room().result).toBeNull();
    expect(h.room().game!.units.some((u) => u.summon?.ownerId === h.room().game!.duel!.team!.seats[x]!.heroId)).toBe(false);
    // the others' budgets were never touched
    expect([0, 1, 2, 3].filter((s) => s !== x).map((s) => used(h, s))).toEqual([0, 0, 0]);
  });
  it('6: repeated quick toggles cannot paralyse the match: total pause per player is bounded by 120 s', async () => {
    const h = await started();
    const x = (h.room().game!.duel!.team!.active + 1) % 4;
    const start = now;
    for (let i = 0; i < 10 && status(h, x) === 'ACTIVE'; i++) {
      await h.close(x);
      tick(59_000); await h.alarm();
      if (status(h, x) !== 'ACTIVE') break;
      await h.reconnect(x);
      tick(500);
    }
    expect(status(h, x)).toBe('DISCONNECTED');
    expect(now - start).toBeLessThanOrEqual(120_000 + 10 * 500 + 59_000);
  });
  it('7: simultaneous disconnections consume each player own budget independently', async () => {
    const h = await started();
    h.setRoom((r) => { r.members[1]!.disconnectUsedMs = 100_000; });
    await h.close(1); await h.close(3);
    tick(20_000); await h.alarm();
    expect(status(h, 1)).toBe('DISCONNECTED'); // only 20 s were left
    expect(status(h, 3)).toBe('ACTIVE');
    tick(40_000); await h.alarm();
    expect(status(h, 3)).toBe('DISCONNECTED');
    expect(used(h, 0)).toBe(0);
    expect(used(h, 2)).toBe(0);
    expect(h.room().game!.duel!.team!.winnerTeam).toBe(0);
  });
  it('9: a Durable Object restart during a disconnection keeps the window and the consumed budget', async () => {
    const h = await started();
    const x = (h.room().game!.duel!.team!.active + 1) % 4;
    h.setRoom((r) => { r.members[x]!.disconnectUsedMs = 90_000; });
    await h.close(x);
    h.restart();
    tick(29_000); await h.alarm();
    expect(status(h, x)).toBe('ACTIVE');
    h.restart();
    tick(1_000); await h.alarm();
    expect(status(h, x)).toBe('DISCONNECTED');
  });
  it('11: a stale close never restarts a disconnection; a late reconnection (missed alarm) is not restored; duplicate alarms are no-ops', async () => {
    const h = await started();
    const x = (h.room().game!.duel!.team!.active + 1) % 4;
    await h.close(x);
    const since = h.room().members[x]!.offlineAt;
    tick(30_000); await h.close(x);        // duplicate/stale close
    expect(h.room().members[x]!.offlineAt).toBe(since);
    tick(31_000);                          // window over, alarm not delivered yet
    await h.reconnect(x);
    expect(status(h, x)).toBe('DISCONNECTED');
    const version = h.room().version;
    await h.alarm(); await h.alarm();
    expect(h.room().version).toBe(version);
  });
  it('turn clock: frozen while a living player is offline (no extension, no reset), resumed with the same remaining time', async () => {
    const h = await started();
    const a = h.room().game!.duel!.team!.active, x = (a + 1) % 4;
    const remaining = h.room().deadline! - now;
    tick(10_000);
    await h.close(x);
    expect(h.room().deadline).toBeNull();
    expect(h.room().offlinePausedTurnMs).toBe(remaining - 10_000);
    tick(45_000); await h.alarm();
    expect(h.room().deadline).toBeNull();
    await h.reconnect(x);
    expect(h.room().deadline).toBe(now + remaining - 10_000);
  });
  it('10: a disconnection during a Seal chain neither extends nor resets the 15 s window', async () => {
    const h = teamHarness();
    await h.start();
    const a = await h.mageTurn(), e1 = (a + 1) % 4;
    h.setRoom((r) => {
      const g = r.game!;
      g.units.find((u) => u.id === g.player.heroId)!.pos = { x: 2, y: 2 };
      g.units.find((u) => u.id === g.duel!.team!.seats[e1]!.heroId)!.pos = { x: 2, y: 4 };
      for (const s of [0, 1, 2, 3]) bankOfSeat(g, s).energy = 9;
      g.player.hand = [{ uid: 'mm', cardId: 'magic_missile' }];
      bankOfSeat(g, e1).hand = [{ uid: 'seal-1', cardId: 'dark_silence_seal' }, { uid: 'cost-1', cardId: 'fireball' }];
      bankOfSeat(g, (e1 + 2) % 4).hand = [];
    });
    await h.command(a, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 2, y: 4 } });
    const deadline = h.room().game!.duel!.team!.chain!.deadline;
    await h.close(e1);
    await h.reconnect(e1);
    await h.close(e1);
    expect(h.room().game!.duel!.team!.chain!.deadline).toBe(deadline);
  });
  afterEach(() => vi.restoreAllMocks());
});


describe('P1: atomic cross-mode player admission (shared tactics_match_reservations)', () => {
  const reservations = () => db.sql.prepare('SELECT user_id, room_code, match_id FROM tactics_match_reservations ORDER BY user_id').all() as { user_id: number; room_code: string; match_id: string | null }[];
  async function lobby(code: string) {
    const h = teamHarness({}, code);
    expect((await h.call('create', 1)).status).toBe(200);
    for (const u of [2, 3, 4]) expect((await h.call('join', u)).status).toBe(200);
    h.connect();
    for (const u of [1, 2, 3]) expect((await h.call('ready', u, { mapRef: 'team_courtyard' })).status).toBe(200);
    return h;
  }
  const ready4 = (h: ReturnType<typeof teamHarness>) => h.call('ready', 4, { mapRef: 'team_courtyard' });
  const activate = async (h: ReturnType<typeof teamHarness>) => { for (const seat of [0, 1, 2, 3]) await h.send(seat, { type: 'battle-ready', protocol: READINESS_PROTOCOL, matchId: h.room().matchId }); };

  it('4: the same four players ready in two rooms at the same time → exactly one starts; the other admits nobody', async () => {
    const a = await lobby('TAAAAAAA'), b = await lobby('TBBBBBBB');
    const [ra, rb] = await Promise.all([ready4(a), ready4(b)]);
    const won = [ra.status, rb.status].filter((s) => s === 200).length;
    expect(won).toBe(1);
    const loser = ra.status === 200 ? b : a;
    expect((ra.status === 200 ? rb : ra).body.error.code).toBe('IN_MATCH');
    expect(loser.room().game).toBeNull();
    expect(loser.room().members.every((m) => !m!.ready)).toBe(true);
    const winner = ra.status === 200 ? a : b;
    expect(reservations().map((r) => r.room_code)).toEqual(Array(4).fill('team:' + winner.room().code));
    expect(new Set(reservations().map((r) => r.match_id))).toEqual(new Set([winner.room().matchId]));
  });
  it('1/2/7: a player in a live 2v2 cannot create, nor join by code, another room; reconnecting to its own room is allowed (11)', async () => {
    const a = await lobby('TAAAAAAA');
    expect((await ready4(a)).status).toBe(200);
    await activate(a);
    const other = teamHarness({}, 'TCCCCCCC');
    expect((await other.call('create', 2)).body.error.code).toBe('IN_MATCH');
    expect((await other.call('create', 5)).status).toBe(200);
    expect((await other.call('join', 3)).body.error.code).toBe('IN_MATCH');
    const again = await a.call('join', 3);
    expect(again.status).toBe(200);
    expect(again.body.seat).toBe(2);
  });
  it('5: 1v1 vs 2v2 start races, both orders: exactly one wins the player (real 0030/0042 triggers)', async () => {
    // 2v2 first → the 1v1 start (same statement pvp.ts runs) aborts with IN_MATCH.
    const a = await lobby('TAAAAAAA');
    db.sql.prepare('INSERT INTO tactics_pvp_rooms (code,player_a,player_b,created_at,expires_at) VALUES (?,?,?,?,?)').run('DUELAAAA', 1, 5, Date.now(), Date.now() + 3600_000);
    expect((await ready4(a)).status).toBe(200);
    expect(() => db.sql.prepare('UPDATE tactics_pvp_rooms SET started_at=? WHERE code=?').run(Date.now(), 'DUELAAAA')).toThrow(/IN_MATCH/);
    expect(reservations().filter((r) => r.room_code === 'DUELAAAA')).toEqual([]);
  });
  it('5b: a started 1v1 player cannot be admitted to a 2v2 start; nothing is reserved for the room', async () => {
    db.sql.prepare('INSERT INTO tactics_pvp_rooms (code,player_a,player_b,created_at,expires_at) VALUES (?,?,?,?,?)').run('DUELCCCC', 4, 5, Date.now(), Date.now() + 3600_000);
    const a = await lobby('TAAAAAAA');
    db.sql.prepare('UPDATE tactics_pvp_rooms SET started_at=? WHERE code=?').run(Date.now(), 'DUELCCCC');
    const r = await ready4(a);
    expect(r.body.error.code).toBe('IN_MATCH');
    expect(a.room().game).toBeNull();
    expect(reservations().filter((x) => x.room_code.startsWith('team:'))).toEqual([]);
    expect(reservations().map((x) => x.room_code)).toEqual(['DUELCCCC', 'DUELCCCC']);
  });
  it('6: Ranked-bot vs 2v2, both orders (the exact conditional reservation of ranked.ts)', async () => {
    const botReserve = (user: number, code: string) => db.sql.prepare(`INSERT INTO tactics_match_reservations(user_id,room_code,kind,expires_at) VALUES(?,?,'BOT',?)
      ON CONFLICT(user_id) DO UPDATE SET room_code=excluded.room_code,kind=excluded.kind,expires_at=excluded.expires_at WHERE tactics_match_reservations.expires_at<=?`).run(user, code, Date.now() + 600_000, Date.now());
    const a = await lobby('TAAAAAAA');
    expect((await ready4(a)).status).toBe(200);
    botReserve(2, 'BOTROOM1'); // 2v2 first: the bot reservation does not overwrite
    expect(reservations().find((r) => r.user_id === 2)!.room_code).toBe('team:TAAAAAAA');
    db.sql.exec("DELETE FROM tactics_match_reservations; UPDATE tactics_team_rooms SET finished_at=1");
    const b = await lobby('TBBBBBBB');
    botReserve(3, 'BOTROOM2'); // bot wins user 3 after the lobby filled: the 2v2 start aborts atomically
    expect((await ready4(b)).body.error.code).toBe('IN_MATCH');
    expect(b.room().game).toBeNull();
    expect(reservations().map((r) => r.room_code)).toEqual(['BOTROOM2']);
  });
  it('9: activation with a missing reservation is aborted (no match, no stale reservation left)', async () => {
    const a = await lobby('TAAAAAAA');
    expect((await ready4(a)).status).toBe(200);
    db.sql.prepare('DELETE FROM tactics_match_reservations WHERE user_id=4').run();
    await activate(a);
    expect(a.room().game).toBeNull();
    expect(reservations()).toEqual([]);
    expect(db.sql.prepare('SELECT started_at FROM tactics_team_rooms WHERE code=?').get('TAAAAAAA')).toMatchObject({ started_at: null });
  });
  it('10/12/13: lost response or DO failure after D1 admitted: the retry reuses the same reservations (no duplicates); a D1 failure leaves the lobby intact', async () => {
    const a = await lobby('TAAAAAAA');
    const before = a.data.get('room');
    expect((await ready4(a)).status).toBe(200);
    // DO crashed after D1 reserved: its storage still holds the lobby state.
    a.data.set('room', before); a.restart();
    a.setRoom((r) => { r.members.forEach((m) => { m!.ready = true; m!.offlineAt = null; }); r.members[3]!.ready = false; });
    expect((await ready4(a)).status).toBe(200);
    expect(a.room().game).not.toBeNull();
    expect(reservations()).toHaveLength(4);
    expect(new Set(reservations().map((r) => r.match_id))).toEqual(new Set([a.room().matchId]));
    // D1 unavailable during the admission: error, lobby unchanged, nothing reserved.
    db.sql.exec('DELETE FROM tactics_match_reservations; UPDATE tactics_team_rooms SET finished_at=1');
    const b = await lobby('TBBBBBBB');
    const original = db.prepare.bind(db);
    db.prepare = (sql: string) => (sql.includes('started_at=?, match_id=?') ? { bind: () => ({ run: async () => { throw Error('D1_ERROR: network'); } }) } : original(sql)) as never;
    await expect(ready4(b)).rejects.toThrow(/D1_ERROR/);
    db.prepare = original;
    b.restart();
    expect(b.room().game).toBeNull();
    expect(reservations()).toEqual([]);
    expect((await ready4(b)).status).toBe(200);
  });
  it('14/16: a cancelled preparation releases exactly its generation; a late cancel of the old generation cannot release the new one', async () => {
    const a = await lobby('TAAAAAAA');
    expect((await ready4(a)).status).toBe(200);
    const oldMatch = a.room().matchId;
    a.setRoom((r) => { r.preparation!.deadline = Date.now() - 1; });
    await a.alarm(); // preparation timed out
    expect(reservations()).toEqual([]);
    a.connect();
    for (const u of [1, 2, 3, 4]) await a.call('ready', u, { mapRef: 'team_courtyard' });
    expect(reservations()).toHaveLength(4);
    db.sql.prepare('UPDATE tactics_team_rooms SET started_at=NULL WHERE code=? AND match_id IS ?').run('TAAAAAAA', oldMatch); // stale cleanup
    db.sql.prepare('DELETE FROM tactics_match_reservations WHERE room_code=?').run('TAAAAAAA'); // 1v1-style cleanup by bare code
    expect(reservations()).toHaveLength(4);
    expect(new Set(reservations().map((r) => r.match_id))).toEqual(new Set([a.room().matchId]));
  });
  it('17: an individual departure releases ONLY that player; 15: the finished match releases the rest and a new match can start; 18: a DO restart keeps the exclusion', async () => {
    const a = await lobby('TAAAAAAA');
    expect((await ready4(a)).status).toBe(200);
    await activate(a);
    await a.call('leave', 2);
    expect(reservations().map((r) => r.user_id)).toEqual([1, 3, 4]);
    a.restart();
    const blocked = teamHarness({}, 'TDDDDDDD');
    expect((await blocked.call('create', 3)).body.error.code).toBe('IN_MATCH');
    expect((await blocked.call('create', 2)).status).toBe(200); // the player who left is free
    await a.call('leave', 4); // team B empty → result
    expect(a.room().result).not.toBeNull();
    expect(reservations()).toEqual([]);
    const next = await lobby('TEEEEEEE');
    expect((await ready4(next)).status).toBe(200);
    expect(reservations()).toHaveLength(4);
  });
});

describe('preparation recovery after a partial D1/DO failure (durable intent, 60 s deadline)', () => {
  let now = 0;
  const reservations = () => (db.sql.prepare('SELECT count(*) AS n FROM tactics_match_reservations').get() as { n: number }).n;
  const startedAt = (code = 'TBCDEFGH') => (db.sql.prepare('SELECT started_at FROM tactics_team_rooms WHERE code=?').get(code) as { started_at: number | null }).started_at;
  async function threeReady() {
    const h = teamHarness();
    await h.fullLobby();
    now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    for (const u of [1, 2, 3]) expect((await h.call('ready', u, { mapRef: 'team_courtyard' })).status).toBe(200);
    return h;
  }
  afterEach(() => vi.restoreAllMocks());

  it('2/3: the preparation write fails after D1 reserved → the alarm (≤ 2 s, no client action) recovers the SAME generation with the SAME deadline, no duplicates', async () => {
    const h = await threeReady();
    const match = h.room().matchId;
    h.faults.putKey = 'initial:';
    await expect(h.call('ready', 4, { mapRef: 'team_courtyard' })).rejects.toThrow('INJECTED_PUT_FAILURE');
    h.restart();
    expect(h.room().game).toBeNull();
    expect(reservations()).toBe(4);
    const intent = h.room().pendingStart!;
    expect(intent).toMatchObject({ matchId: match, deadline: intent.at + 60_000 });
    expect(Math.min(...h.alarms.slice(-2)) - now).toBeLessThanOrEqual(2000);
    now += 2000; await h.alarm();
    expect(h.room().game).not.toBeNull();
    expect(h.room().matchId).toBe(match);
    expect(h.room().preparation!.deadline).toBe(intent.deadline);
    expect(h.room().pendingStart).toBeUndefined();
    expect(reservations()).toBe(4);
    // Nobody acknowledges: the existing 60 s timeout cancels and releases exactly this generation.
    now = intent.deadline; await h.alarm();
    expect(h.room().game).toBeNull();
    expect(reservations()).toBe(0);
  });
  it('2: if the DO only comes back after the deadline, the preparation is cancelled and released at once (not 30 min), readies reset', async () => {
    const h = await threeReady();
    h.faults.putKey = 'initial:';
    await expect(h.call('ready', 4, { mapRef: 'team_courtyard' })).rejects.toThrow();
    const match = h.room().matchId;
    now += 61_000; h.restart(); await h.alarm();
    expect(reservations()).toBe(0);
    expect(startedAt()).toBeNull();
    expect(h.room().pendingStart).toBeUndefined();
    expect(h.room().matchId).not.toBe(match);
    expect(h.room().members.every((m) => !m!.ready)).toBe(true);
    // 8: the same four can prepare again legitimately.
    h.connect();
    for (const u of [1, 2, 3, 4]) expect((await h.call('ready', u, { mapRef: 'team_courtyard' })).status).toBe(200);
    expect(h.room().game).not.toBeNull();
    expect(reservations()).toBe(4);
  });
  it('4: a DO restart keeps the intent and its absolute deadline, and schedules reconciliation by itself', async () => {
    const h = await threeReady();
    h.faults.putKey = 'initial:';
    await expect(h.call('ready', 4, { mapRef: 'team_courtyard' })).rejects.toThrow();
    const intent = h.room().pendingStart!;
    now += 10_000;
    const before = h.alarms.length;
    h.restart(); await h.call('state', 1).catch(() => null);
    expect(h.room().pendingStart).toEqual(intent);
    expect(h.alarms.length).toBeGreaterThan(before);
    expect(h.alarms.at(-1)! - now).toBeLessThanOrEqual(2000);
  });
  it('5: uncertain D1 outcome — applied-then-error recovers; not-applied cancels; D1 down during reconciliation keeps the intent and retries', async () => {
    const original = db.prepare.bind(db);
    // (a) the UPDATE was applied but its response was lost
    let h = await threeReady();
    db.prepare = ((sql: string) => sql.includes('started_at=?, match_id=?') ? { bind: (...a: unknown[]) => ({ run: async () => { await original(sql).bind(...a).run(); throw Error('D1_ERROR: network lost after commit'); } }) } : original(sql)) as never;
    await expect(h.call('ready', 4, { mapRef: 'team_courtyard' })).rejects.toThrow('D1_ERROR');
    db.prepare = original;
    expect(reservations()).toBe(4);
    now += 2000; await h.alarm();
    expect(h.room().game).not.toBeNull();
    expect(reservations()).toBe(4);
    vi.restoreAllMocks();
    db.sql.exec('DELETE FROM tactics_match_reservations; DELETE FROM tactics_team_room_members; DELETE FROM tactics_team_rooms;');
    // (b) the UPDATE never reached D1
    h = await threeReady();
    db.prepare = ((sql: string) => sql.includes('started_at=?, match_id=?') ? { bind: () => ({ run: async () => { throw Error('D1_ERROR: unavailable'); } }) } : original(sql)) as never;
    await expect(h.call('ready', 4, { mapRef: 'team_courtyard' })).rejects.toThrow('D1_ERROR');
    // (c) D1 still down when the alarm runs: the intent survives, the alarm is retried
    db.prepare = ((sql: string) => { if (sql.includes('tactics_match_reservations')) throw Error('D1_ERROR: unavailable'); return original(sql); }) as never;
    now += 2000; await expect(h.alarm()).rejects.toThrow('D1_ERROR');
    h.restart();
    expect(h.room().pendingStart).toBeDefined();
    db.prepare = original;
    now += 2000; await h.alarm();
    expect(h.room().pendingStart).toBeUndefined();
    // Re-checked in D1 (not assumed): nothing was reserved → that generation is cancelled cleanly.
    expect(h.room().game).toBeNull();
    expect(reservations()).toBe(0);
    expect(h.room().members.every((m) => !m!.ready)).toBe(true);
    void startedAt;
  });
  it('6/7: a duplicate, late or older-generation alarm never releases a newer preparation or an ACTIVE match', async () => {
    const h = await threeReady();
    h.faults.putKey = 'initial:';
    await expect(h.call('ready', 4, { mapRef: 'team_courtyard' })).rejects.toThrow();
    const stale = h.room().pendingStart!;
    now += 61_000; h.restart(); await h.alarm(); // cancelled
    h.connect();
    for (const u of [1, 2, 3, 4]) await h.call('ready', u, { mapRef: 'team_courtyard' });
    for (const seat of [0, 1, 2, 3]) await h.send(seat, { type: 'battle-ready', protocol: READINESS_PROTOCOL, matchId: h.room().matchId });
    expect(h.room().preparation!.phase).toBe('ACTIVE');
    await h.alarm(); await h.alarm(); // duplicate/late alarms
    expect(reservations()).toBe(4);
    h.setRoom((r) => { r.pendingStart = stale; }); // an intent of the OLD generation resurfacing
    await h.alarm();
    expect(h.room().pendingStart).toBeUndefined();
    expect(h.room().preparation!.phase).toBe('ACTIVE');
    expect(reservations()).toBe(4);
    expect(startedAt()).not.toBeNull();
  });
  it('10: if the intent itself (room write or alarm) cannot be persisted, nothing is reserved', async () => {
    let h = await threeReady();
    h.faults.alarm = true;
    await expect(h.call('ready', 4, { mapRef: 'team_courtyard' })).rejects.toThrow('INJECTED_ALARM_FAILURE');
    expect(reservations()).toBe(0);
    expect(startedAt()).toBeNull();
    vi.restoreAllMocks();
    db.sql.exec('DELETE FROM tactics_team_room_members; DELETE FROM tactics_team_rooms;');
    h = await threeReady();
    h.faults.putKey = 'room';
    await expect(h.call('ready', 4, { mapRef: 'team_courtyard' })).rejects.toThrow('INJECTED_PUT_FAILURE');
    expect(reservations()).toBe(0);
    expect(startedAt()).toBeNull();
  });
  it('9: a normal preparation is unchanged: intent cleared with the persisted preparation, four acks start the match', async () => {
    const h = teamHarness();
    await h.start();
    expect(h.room().pendingStart).toBeUndefined();
    expect(h.room().preparation!.phase).toBe('ACTIVE');
    expect(reservations()).toBe(4);
  });
});


describe('preparation state integrity: frozen participants, exact reservations', () => {
  let now = 0;
  const holders = () => (db.sql.prepare('SELECT user_id FROM tactics_match_reservations ORDER BY user_id').all() as { user_id: number }[]).map((r) => r.user_id);
  async function pendingAfterFailure() {
    const h = teamHarness();
    await h.fullLobby();
    now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    for (const u of [1, 2, 3]) await h.call('ready', u, { mapRef: 'team_courtyard' });
    h.faults.putKey = 'initial:';
    await expect(h.call('ready', 4, { mapRef: 'team_courtyard' })).rejects.toThrow('INJECTED_PUT_FAILURE');
    expect(h.room().pendingStart).toBeDefined();
    expect(holders()).toEqual([1, 2, 3, 4]);
    return h;
  }
  /** Four rows, wrong identity: user 4's reservation of this generation replaced by user 5. */
  const swap4for5 = (code: string, match: string) => {
    db.sql.prepare('DELETE FROM tactics_match_reservations WHERE user_id=4').run();
    db.sql.prepare("INSERT INTO tactics_match_reservations(user_id,room_code,kind,expires_at,match_id) VALUES(5,?,'HUMAN',?,?)").run('team:' + code, Date.now() + 3600_000, match);
  };
  afterEach(() => vi.restoreAllMocks());

  it('2 (equivalent): a participant cannot be replaced during pendingStart; a departure cancels the generation first and no match ever starts with the newcomer and old reservations', async () => {
    const h = await pendingAfterFailure();
    const frozen = h.room().pendingStart!;
    expect(frozen.seats.map((s) => s.userId)).toEqual([1, 2, 3, 4]);
    expect((await h.call('join', 5)).body.error.code).toBe('ROOM_PREPARING'); // seat still taken / frozen
    expect((await h.call('leave', 4)).status).toBe(200);
    expect(holders()).toEqual([]); // the whole generation was cancelled before the lobby changed
    expect(h.room().pendingStart).toBeUndefined();
    expect(h.room().matchId).not.toBe(frozen.matchId);
    now += 2000; await h.alarm();
    expect(h.room().game).toBeNull();
    // 5: the newcomer joins the (unlocked) lobby and a legitimate preparation reserves exactly 1,2,3,5.
    expect((await h.call('join', 5)).status).toBe(200);
    h.connect();
    for (const u of [1, 2, 3, 5]) expect((await h.call('ready', u, { mapRef: 'team_courtyard' })).status).toBe(200);
    expect(h.room().game).not.toBeNull();
    expect(holders()).toEqual([1, 2, 3, 5]);
  });
  it('3a: four reservations with a wrong identity are detected on RECOVERY → cancelled, nothing extra acquired', async () => {
    const h = await pendingAfterFailure();
    const match = h.room().pendingStart!.matchId;
    swap4for5('TBCDEFGH', match);
    now += 2000; await h.alarm();
    expect(h.room().game).toBeNull();
    expect(h.room().pendingStart).toBeUndefined();
    expect(holders()).toEqual([]);
    expect(h.room().members.map((m) => m?.id)).toEqual([1, 2, 3, 4]);
  });
  it('3b: four reservations with a wrong identity are detected on ACTIVATION → aborted, never ACTIVE', async () => {
    const h = teamHarness();
    await h.fullLobby();
    for (const u of [1, 2, 3, 4]) await h.call('ready', u, { mapRef: 'team_courtyard' });
    swap4for5('TBCDEFGH', h.room().matchId);
    for (const seat of [0, 1, 2, 3]) await h.send(seat, { type: 'battle-ready', protocol: READINESS_PROTOCOL, matchId: h.room().matchId });
    expect(h.room().game).toBeNull();
    expect(h.room().preparation).toBeUndefined();
    expect(holders()).toEqual([]);
  });
  it('6/7: during pendingStart map, teams, champion/deck, new joins and invitations cannot alter the frozen preparation', async () => {
    const h = await pendingAfterFailure();
    const frozen = structuredClone(h.room().pendingStart!);
    expect((await h.call('map', 1, { mapId: 'team_bridge' })).body.error.code).toBe('MAP_LOCKED');
    expect((await h.call('seat', 1, { from: 1, seat: 3 })).body.error.code).toBe('SEATS_LOCKED');
    expect((await h.call('loadout', 2, { loadout: MAGE })).body.error.code).toBe('ROOM_PREPARING');
    expect((await h.call('join', 5)).body.error.code).toBe('ROOM_PREPARING'); // also the path of an invitation accept
    expect(h.room().pendingStart).toEqual(frozen);
    expect(h.room().mapId).toBe('team_courtyard');
    // the recovered match uses the frozen loadouts and map
    now += 2000; await h.alarm();
    expect(h.room().game!.mapId).toBe('team_courtyard');
    expect(h.room().game!.units.find((u) => u.id === 'champion-b1')!.defId).toBe(frozen.seats[1]!.loadout.heroId);
  });
  it('8: a legitimate participant reconnecting during pendingStart keeps seat, generation and deadline', async () => {
    const h = await pendingAfterFailure();
    const frozen = structuredClone(h.room().pendingStart!);
    const again = await h.call('join', 3);
    expect(again.status).toBe(200);
    expect(again.body.seat).toBe(2);
    await h.close(2); await h.reconnect(2);
    expect(h.room().pendingStart).toEqual(frozen);
  });
  it('9: a failed cancellation never mutates the lobby early nor orphans reservations (leave and preparation timeout)', async () => {
    const h = await pendingAfterFailure();
    const original = db.prepare.bind(db);
    db.prepare = ((sql: string) => (sql.includes('SET started_at=NULL') ? { bind: () => ({ run: async () => { throw Error('D1_ERROR: down'); } }) } : original(sql))) as never;
    const left = await h.call('leave', 4);
    expect(left.status).toBe(503);
    expect(left.body.error.code).toBe('PREPARATION_CANCEL_RETRY');
    expect(h.room().members.map((m) => m?.id)).toEqual([1, 2, 3, 4]);
    expect(h.room().pendingStart).toBeDefined();
    expect(holders()).toEqual([1, 2, 3, 4]);
    db.prepare = original;
    expect((await h.call('leave', 4)).status).toBe(200);
    expect(holders()).toEqual([]);
    // preparation timeout with D1 down: stays PREPARING (reservations intact), released on retry
    vi.restoreAllMocks();
    db.sql.exec('DELETE FROM tactics_team_room_members; DELETE FROM tactics_team_rooms;');
    const p = teamHarness({}, 'TPPPPPPP');
    await p.fullLobby();
    for (const u of [1, 2, 3, 4]) await p.call('ready', u, { mapRef: 'team_courtyard' });
    p.setRoom((r) => { r.preparation!.deadline = Date.now() - 1; });
    db.prepare = ((sql: string) => (sql.includes('SET started_at=NULL') ? { bind: () => ({ run: async () => { throw Error('D1_ERROR: down'); } }) } : original(sql))) as never;
    await expect(p.alarm()).rejects.toThrow('D1_ERROR');
    p.restart();
    expect(p.room().preparation!.phase).toBe('PREPARING');
    expect(holders()).toEqual([1, 2, 3, 4]);
    db.prepare = original;
    await p.alarm();
    expect(p.room().game).toBeNull();
    expect(holders()).toEqual([]);
  });
});
