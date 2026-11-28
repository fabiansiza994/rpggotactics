/* eslint-disable @typescript-eslint/no-explicit-any -- JSON views are asserted structurally. */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONTENT, createProfile } from '../src/game';
import { validateLoadout } from '../src/game/pvp/duel';
import { fallbackDiscardUid } from '../src/game/domain/cards/hand-limit';
import { competitiveFixture } from './support/competitive-profile';
import { PvPMatchRoom, type Room } from '../server/src/pvp';
import { handle } from '../server/src/index';
import { customMapRoute, resolvePlayableMap } from '../server/src/customMaps';
import { pvpHistoryRoute } from '../server/src/pvpHistory';
import type { Env } from '../server/src/db';
import { addAccount, memoryD1, verifiedSession } from './support/d1';
import { blankCustomMap, paintTiles, serializeCustomMap, type CustomMapBody } from '../src/game/maps/custom-map';
import { READINESS_PROTOCOL } from '../src/protocol/battleReadiness';
import { INFORMED_RESPONSE_PROTOCOL } from '../src/protocol/negationResponse';

const profile = createProfile(DEFAULT_CONTENT);
for (const hero of ['mage', 'summoner']) {
  const p = competitiveFixture(hero).profile;
  profile.heroes[hero] = p.heroes[hero]!;
  profile.heroes[hero]!.activeDeckId = 'competitive';
}
const loads = [validateLoadout(profile, 'mage'), validateLoadout(profile, 'summoner')] as const;

class FakeSocket {
  messages: string[] = [];
  closed = false;
  constructor(public seat: number, public sid: string) {}
  /** SEC-002: an authenticated socket carries its verified session identity. */
  deserializeAttachment() { return { seat: this.seat, sid: this.sid }; }
  serializeAttachment() {}
  send(s: string) { this.messages.push(s); }
  close() { this.closed = true; }
}

type Db = ReturnType<typeof memoryD1>;
let db: Db;
beforeEach(() => {
  vi.useRealTimers();
  db = memoryD1({ legacyProfiles: true });
  for (const f of ['0004_pvp.sql', '0005_pvp_dominion.sql', '0006_pvp_maps.sql', '0009_tactics_social.sql', '0010_pvp_room_started.sql', '0019_tactics_pvp_history.sql', '0041_tactics_custom_maps.sql'])
    db.sql.exec(readFileSync(new URL(`../server/migrations/${f}`, import.meta.url), 'utf8'));
  // Room seats 1 and 2 are real accounts (Mastery only credits existing users).
  addAccount(db, 'seat_one');
  addAccount(db, 'seat_two');
});

/** Saves a map for `owner` through the real API and returns the frozen room definition. */
async function savedMap(owner: number, body: CustomMapBody = paintTiles(blankCustomMap(), [{ x: 2, y: 3 }, { x: 6, y: 3 }], 'P')) {
  const res = await customMapRoute(new Request('https://t/api/tactics/maps', { method: 'POST', body: JSON.stringify({ map: JSON.parse(serializeCustomMap(body)) }) }), { DB: db }, { userId: owner });
  const created = ((await res!.json()) as any).map;
  const resolved = await resolvePlayableMap(db, owner, { mapId: created.id, revision: created.revision });
  if ('error' in resolved) throw Error(resolved.error);
  return { created, def: { ref: resolved.ref, name: resolved.name, revision: resolved.revision, map: resolved.body, pvp: resolved.pvp } };
}

function roomHarness(env: Record<string, unknown> = {}, code = 'ABCDEFGH') {
  const data = new Map<string, unknown>(), sockets: FakeSocket[] = [];
  let init = Promise.resolve();
  const ctx = {
    storage: {
      get: async <T>(k: string) => structuredClone(data.get(k)) as T | undefined,
      put: async (k: string, v: unknown) => void data.set(k, structuredClone(v)),
      setAlarm: async () => {},
      deleteAlarm: async () => {},
    },
    blockConcurrencyWhile: <T>(fn: () => Promise<T>) => { const p = fn(); init = p.then(() => {}); return p; },
    acceptWebSocket: () => {},
    getWebSockets: (tag?: string) => sockets.filter((s) => !s.closed && (tag === undefined || s.seat === Number(tag))),
  };
  const make = () => new PvPMatchRoom(ctx as unknown as ConstructorParameters<typeof PvPMatchRoom>[0], { DB: db, MASTERY_ENABLED: '1', ...env } as Env);
  let live = make();
  async function call(path: string, user: number, body: Record<string, unknown> = {}) {
    await init;
    const res = await live.fetch(new Request('https://room/' + path, {
      method: 'POST',
      headers: { 'X-Pvp-User': String(user), 'X-Pvp-Name': 'QA' + user, 'X-Pvp-Readiness': READINESS_PROTOCOL, 'X-Pvp-Negation': INFORMED_RESPONSE_PROTOCOL },
      body: JSON.stringify({ code, loadout: loads[user === 1 ? 0 : 1], ...body }),
    }));
    return { status: res.status, body: (await res.json()) as any };
  }
  const room = () => data.get('room') as Room;
  const connect = () => {
    sockets.push(new FakeSocket(0, verifiedSession(db, `seat0-${sockets.length}`)), new FakeSocket(1, verifiedSession(db, `seat1-${sockets.length}`)));
    room().members.forEach((m) => (m.offlineAt = null));
    data.set('room', room());
    live = make(); // storage recovery = the room as any restarted DO sees it
  };
  const restart = () => { live = make(); };
  const send = (seat: number, msg: unknown) =>
    live.webSocketMessage(sockets[seat] as unknown as Parameters<PvPMatchRoom['webSocketMessage']>[0], JSON.stringify(msg));
  async function toRound2() {
    // Battle readiness (both seats acknowledge the prepared field) before any turn command.
    for (const seat of [0, 1]) await send(seat, { type: 'battle-ready', protocol: READINESS_PROTOCOL, matchId: room().matchId });
    for (let i = 0; i < 2; i++) {
      const r = room();
      const discard = fallbackDiscardUid(r.game!);
      await send(r.game!.duel!.active, { id: crypto.randomUUID(), version: r.version, command: discard ? { type: 'END_TURN', discardUid: discard } : { type: 'END_TURN' } });
    }
  }
  return { call, room, connect, restart, send, toRound2, data, sockets };
}

describe('private 1v1 rooms with a frozen custom map', () => {
  it('starts on the exact frozen revision and every seat sees name, revision and body', async () => {
    const { def } = await savedMap(1);
    const h = roomHarness();
    expect((await h.call('create', 1, { mode: 'DUEL', customMapDef: def })).status).toBe(200);
    const joined = await h.call('join', 2);
    expect(joined.body.mapId).toBe(def.ref);
    expect(joined.body.customMap).toMatchObject({ ref: def.ref, name: 'Nueva arena', revision: 1 });
    expect(joined.body.customMap.map.layout[3]).toBe('..P...P..');
    h.connect();
    expect((await h.call('ready', 1, { mapRef: def.ref })).status).toBe(200);
    expect((await h.call('ready', 2, { mapRef: def.ref })).status).toBe(200);
    const game = h.room().game!;
    expect(game.mapId).toBe(def.ref);
    expect(game.scenarioId).toBe('private_duel');
    expect(game.obstacles.map((o) => `${o.defId}@${o.pos.x},${o.pos.y}`).sort()).toEqual(['pillar@2,3', 'pillar@6,3']);
    expect(game.board).toMatchObject({ width: 9, height: 7 });
    const champions = game.units.filter((u) => u.kind === 'HERO').map((u) => `${u.pos.x},${u.pos.y}`).sort();
    expect(champions).toEqual(['4,0', '4,6']);
  });

  it('«Listo» accepts one exact revision: a stale or missing mapRef is refused', async () => {
    const { def } = await savedMap(1);
    const h = roomHarness();
    await h.call('create', 1, { customMapDef: def });
    await h.call('join', 2);
    h.connect();
    expect((await h.call('ready', 2)).body.error.code).toBe('MAP_CHANGED');
    expect((await h.call('ready', 2, { mapRef: 'custom:map_AAAAAAAAAAAAAAAA@1' })).body.error.code).toBe('MAP_CHANGED');
    expect((await h.call('ready', 2, { mapRef: def.ref })).status).toBe(200);
  });

  it('the host changing the map resets every «Listo»; the guest cannot change it', async () => {
    const first = await savedMap(1);
    const second = await savedMap(1, paintTiles(blankCustomMap(), [{ x: 4, y: 3 }], 'A'));
    const h = roomHarness();
    await h.call('create', 1, { customMapDef: first.def });
    await h.call('join', 2);
    h.connect();
    await h.call('ready', 2, { mapRef: first.def.ref });
    expect(h.room().members[1]!.ready).toBe(true);
    expect((await h.call('map', 2, { customMapDef: second.def })).status).toBe(409);
    const changed = await h.call('map', 1, { customMapDef: second.def });
    expect(changed.body.mapId).toBe(second.def.ref);
    expect(h.room().members.map((m) => m.ready)).toEqual([false, false]);
    // Back to an official arena: the frozen custom definition is dropped.
    const official = await h.call('map', 1, { mapId: 'broken_bridge' });
    expect(official.body).toMatchObject({ mapId: 'broken_bridge', customMap: null });
    expect(h.room().customMap).toBeUndefined();
  });

  it('editing or deleting the source map never changes an admitted match, and a restarted room recovers it', async () => {
    const { created, def } = await savedMap(1);
    const h = roomHarness();
    await h.call('create', 1, { customMapDef: def });
    await h.call('join', 2);
    h.connect();
    await h.call('ready', 1, { mapRef: def.ref });
    await h.call('ready', 2, { mapRef: def.ref });
    const board = JSON.stringify(h.room().game!.board);
    // The owner rewrites and then deletes the map.
    const put = await customMapRoute(new Request(`https://t/api/tactics/maps/${created.id}`, { method: 'PUT', body: JSON.stringify({ baseRevision: 1, map: JSON.parse(serializeCustomMap(fillMap())) }) }), { DB: db }, { userId: 1 });
    expect(put!.status).toBe(200);
    await customMapRoute(new Request(`https://t/api/tactics/maps/${created.id}`, { method: 'DELETE' }), { DB: db }, { userId: 1 });
    h.restart();
    await h.toRound2();
    expect(JSON.stringify(h.room().game!.board)).toBe(board);
    expect(h.room().customMap!.map.layout[3]).toBe('..P...P..');
    expect(h.room().game!.round).toBe(2);
    // What the guest's socket receives after the source map changed: still revision 1.
    const snapshot = h.sockets[1]!.messages.map((m) => JSON.parse(m)).filter((m) => m.type === 'snapshot').at(-1);
    expect(snapshot.customMap).toMatchObject({ revision: 1, ref: def.ref });
    expect(snapshot.customMap.map.layout[3]).toBe('..P...P..');
  });

  it('a finished custom match keeps history as custom:id@rev and grants no Mastery; official maps still do', async () => {
    const { def } = await savedMap(1);
    const custom = roomHarness();
    await custom.call('create', 1, { customMapDef: def });
    await custom.call('join', 2);
    custom.connect();
    await custom.call('ready', 1, { mapRef: def.ref });
    await custom.call('ready', 2, { mapRef: def.ref });
    await custom.toRound2();
    expect(custom.room().game!.round).toBe(2);
    await custom.send(1, { type: 'surrender' });
    const match = db.sql.prepare('SELECT map_id, winner FROM tactics_pvp_matches').get() as { map_id: string; winner: number };
    expect(match).toEqual({ map_id: def.ref, winner: 1 });
    expect(db.sql.prepare('SELECT count(*) AS n FROM tactics_mastery_ledger').get()).toEqual({ n: 0 });
    // Control: the same flow on an official arena still grants the existing Mastery XP.
    const official = roomHarness({}, 'HJKLMNPQ');
    await official.call('create', 1, { mapId: 'broken_bridge' });
    await official.call('join', 2);
    official.connect();
    await official.call('ready', 1);
    await official.call('ready', 2);
    await official.toRound2();
    await official.send(1, { type: 'surrender' });
    expect((db.sql.prepare('SELECT count(*) AS n FROM tactics_mastery_ledger').get() as { n: number }).n).toBeGreaterThan(0);
    // History: the custom duel is listed and labelled; general stats only count the official match.
    const modes = db.sql.prepare('SELECT mode, count(*) AS n FROM tactics_pvp_match_players GROUP BY mode ORDER BY mode').all();
    expect(modes).toEqual([{ mode: 'CUSTOM_DUEL', n: 2 }, { mode: 'DUEL', n: 2 }]);
    const get = async (path: string) => {
      const res = await pvpHistoryRoute(new Request('https://t/api/tactics/pvp/' + path), { DB: db } as Env, { userId: 1, username: 'seat_one' });
      return (await res!.json()) as any;
    };
    const history = await get('history');
    expect(history.matches.map((m: any) => m.mode).sort()).toEqual(['CUSTOM_DUEL', 'DUEL']);
    const stats = await get('stats');
    expect(stats.overall.matches).toBe(1);
    expect(stats.byMode.map((m: any) => m.mode)).toEqual(['DUEL']);
    expect(stats.custom).toMatchObject({ matches: 1, wins: 1 });
    const customId = history.matches.find((m: any) => m.mode === 'CUSTOM_DUEL').matchId;
    const detail = await get('history/' + customId);
    expect(detail.customMap).toEqual({ name: 'Nueva arena', revision: 1 });
    const h2h = await get('head-to-head/seat_two');
    expect(h2h.matchesPlayed).toBe(1);
  });
});

describe('Arcane Negation 2.0 on a custom map', () => {
  it('Sello del Silencio: informed 15 s window with the announced card, then the seal negates the cast', async () => {
    const { def } = await savedMap(1);
    const h = roomHarness();
    // Both seats play the Mage, so the arranged Mage cast is legal whichever seat the coin flip starts.
    await h.call('create', 1, { customMapDef: def });
    await h.call('join', 2, { loadout: loads[0] });
    h.connect();
    await h.call('ready', 1, { mapRef: def.ref });
    await h.call('ready', 2, { mapRef: def.ref, loadout: loads[0] });
    for (const seat of [0, 1]) await h.send(seat, { type: 'battle-ready', protocol: READINESS_PROTOCOL, matchId: h.room().matchId });
    expect(h.room().responseProtocol).toBe(INFORMED_RESPONSE_PROTOCOL);
    // Arrange a legal cast and a legal response (as the Negation 2.0 room tests do), on this board.
    const room = h.room(), game = room.game!, active = game.duel!.active;
    game.player.energy = 5;
    game.player.hand = [{ uid: 'cast', cardId: 'magic_missile' }];
    game.duel!.other.energy = 3;
    game.duel!.other.hand = [{ uid: 'seal', cardId: 'dark_silence_seal' }, { uid: 'cost', cardId: 'fireball' }];
    game.units.find((u) => u.id === game.player.heroId)!.pos = { x: 3, y: 2 };
    game.units.find((u) => u.id === game.duel!.other.heroId)!.pos = { x: 4, y: 2 };
    h.data.set('room', room);
    h.restart();
    const before = Date.now();
    await h.send(active, { id: 'cast-1', version: room.version, command: { type: 'PLAY_CARD', cardUid: 'cast', target: { x: 4, y: 2 } } });
    const pending = h.room().game!.pendingCast!;
    expect(pending).toBeDefined();
    expect(pending.deadline - before).toBeGreaterThanOrEqual(14_000);
    expect(pending.deadline - before).toBeLessThanOrEqual(16_000);
    const defenderView = h.sockets[1 - active]!.messages.map((m) => JSON.parse(m)).filter((m) => m.type === 'snapshot').at(-1);
    expect(defenderView.game.responseWindow.announcement.card.id).toBe('magic_missile');
    expect(defenderView.customMap.ref).toBe(def.ref);
    const rivalHp = h.room().game!.units.find((u) => u.id === h.room().game!.duel!.other.heroId)!.hp;
    await h.send(1 - active, { id: 'seal-1', version: h.room().version, command: { type: 'SILENCE_RESPONSE', windowId: pending.id, pass: false, sealUid: 'seal', discardUid: 'cost' } });
    const after = h.room().game!;
    expect(after.pendingCast).toBeUndefined();
    expect(after.units.find((u) => u.id === after.duel!.other.heroId)!.hp).toBe(rivalHp);
    expect(after.duel!.other.energy).toBeLessThan(3);
    expect(after.mapId).toBe(def.ref);
    expect(after.obstacles).toHaveLength(2);
  });
});

function fillMap() {
  return paintTiles(blankCustomMap(), [{ x: 0, y: 3 }, { x: 8, y: 3 }], '#');
}

describe('outer Worker: custom maps are resolved by the server, never trusted from the client', () => {
  async function outer(token: string, path: string, body: Record<string, unknown>, sid?: string) {
    const forwarded: Record<string, unknown>[] = [];
    const env = {
      DB: db,
      PVP_ROOMS: {
        idFromName: (n: string) => n,
        get: () => ({ fetch: async (r: Request) => { forwarded.push((await r.json()) as Record<string, unknown>); return new Response('{}'); } }),
      },
    } as unknown as Env;
    const res = await handle(new Request(`https://api.test/api/tactics/pvp/${path}?readinessProtocol=${READINESS_PROTOCOL}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }), env);
    void sid;
    return { status: res.status, body: (await res.json()) as any, forwarded };
  }
  async function account(name: string) {
    const a = addAccount(db, name);
    verifiedSession(db, name);
    const profileRes = await handle(new Request('https://api.test/api/tactics/profile', { method: 'POST', headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' }, body: '{}' }), { DB: db } as unknown as Env);
    expect(profileRes.status).toBe(200);
    return a;
  }

  it('a client-sent definition is discarded; a playable map is resolved and frozen by the Worker', async () => {
    const a = await account('room_owner');
    const forged = { ref: 'custom:map_AAAAAAAAAAAAAAAA@1', name: 'x', revision: 1, map: {}, pvp: { layout: ['#'] } };
    const plain = await outer(a.token, 'create', { heroId: 'mage', customMapDef: forged });
    expect(plain.forwarded[0]!.customMapDef).toBeUndefined();
    const { created } = await savedMap(a.id);
    const ok = await outer(a.token, 'create', { heroId: 'mage', mode: 'DOMINION', customMap: { mapId: created.id, revision: 1 }, customMapDef: forged });
    // Dominion + custom map is refused; Duel is resolved server-side.
    expect(ok.status).toBe(400);
    const duel = await outer(a.token, 'create', { heroId: 'mage', customMap: { mapId: created.id, revision: 1 }, customMapDef: forged });
    expect(duel.status).toBe(200);
    expect(duel.forwarded[0]!.customMapDef).toMatchObject({ ref: `custom:${created.id}@1`, revision: 1 });
    expect(duel.forwarded[0]!.mode).toBe('DUEL');
  });

  it('drafts, foreign maps without a code and unknown revisions are refused', async () => {
    const a = await account('room_a');
    const b = await account('room_b');
    const { created } = await savedMap(a.id);
    expect((await outer(b.token, 'create', { heroId: 'mage', customMap: { mapId: created.id, revision: 1 } })).status).toBe(400);
    expect((await outer(b.token, 'create', { heroId: 'mage', customMap: { code: created.shareCode, revision: 1 } })).status).toBe(200);
    expect((await outer(a.token, 'create', { heroId: 'mage', customMap: { mapId: created.id, revision: 9 } })).status).toBe(400);
    const draft = await savedMap(a.id, { ...blankCustomMap(), spawns: { A: [], B: [] } }).catch((e: Error) => e.message);
    expect(draft).toBe('INVALID_MAP');
  });
});
