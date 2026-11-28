/* eslint-disable @typescript-eslint/no-explicit-any -- JSON views are asserted structurally. */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { handle } from '../server/src/index';
import { customMapRoute, type CustomMapDeps } from '../server/src/customMaps';
import { PvPMatchRoom, type Room } from '../server/src/pvp';
import { duelView } from '../src/game/pvp/duel';
import type { Env } from '../server/src/db';
import { addAccount, memoryD1 } from './support/d1';
import { blankCustomMap, paintTiles, serializeCustomMap, type CustomMapBody } from '../src/game/maps/custom-map';
import { CUSTOM_MAP_LIMITS as L } from '../src/game/maps/limits';
import { READINESS_PROTOCOL } from '../src/protocol/battleReadiness';
import { presentationSceneId, encounterIdentity, battlefieldStyle } from '../src/presentation/assets/visualIdentity';
import { sceneAssetIds } from '../src/presentation/loading/sceneAssets';
import { createBattle } from '../src/game/engine/setup';
import { customMapScenario } from '../src/game/maps/custom-map';
import { DEFAULT_CONTENT } from '../src/game';

type Db = ReturnType<typeof memoryD1>;
let db: Db;
let clock = 1_900_000_000_000;
const deps: CustomMapDeps = { now: () => clock, random: (n) => crypto.getRandomValues(new Uint8Array(n)) };
beforeEach(() => {
  db = memoryD1({ legacyProfiles: true });
  for (const f of ['0004_pvp.sql', '0005_pvp_dominion.sql', '0006_pvp_maps.sql', '0009_tactics_social.sql', '0010_pvp_room_started.sql', '0019_tactics_pvp_history.sql', '0041_tactics_custom_maps.sql'])
    db.sql.exec(readFileSync(new URL(`../server/migrations/${f}`, import.meta.url), 'utf8'));
  clock += 86_400_000;
});
const body = (b: CustomMapBody) => JSON.parse(serializeCustomMap(b));
async function mapCall(user: number, method: string, path: string, payload?: unknown) {
  const res = await customMapRoute(new Request('https://t/api/tactics/maps' + path, { method, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) }), { DB: db }, { userId: user }, deps);
  return { status: res!.status, data: (await res!.json()) as any };
}
/** A distinct READY (or DRAFT) body per save. */
const variant = (i: number, ready = true): CustomMapBody => {
  const b = paintTiles(blankCustomMap(), [{ x: i % 9, y: 3 }, { x: (i * 5) % 9, y: 2 }], i % 2 ? 'C' : 'A');
  return ready ? { ...b, description: `v${i}` } : { ...b, description: `v${i}`, spawns: { A: [], B: [] } };
};
const revisions = (id: string) =>
  (db.sql.prepare('SELECT revision FROM tactics_custom_map_revisions WHERE map_id = ? ORDER BY revision').all(id) as { revision: number }[]).map((r) => r.revision);

describe('revision retention: editing never gets blocked', () => {
  it('120 saves later the map is still editable; the latest 20 are kept and old ones pruned', async () => {
    const { map } = (await mapCall(1, 'POST', '', { map: body(variant(0)) })).data;
    let base = 1;
    for (let i = 1; i <= 120; i++) {
      clock += 21_000; // within the 30 writes / 10 min limit
      const r = await mapCall(1, 'PUT', `/${map.id}`, { baseRevision: base, map: body(variant(i)) });
      expect(r.status).toBe(200);
      base = r.data.map.revision;
    }
    expect(base).toBe(121);
    const kept = revisions(map.id);
    for (let rev = 102; rev <= 121; rev++) expect(kept).toContain(rev);
    expect(kept).not.toContain(1);
    // Bound: the latest 20 + what is still inside the write window (never more than ~30 + 20).
    expect(kept.length).toBeLessThanOrEqual(L.revisionsKept + L.maxWritesPerWindow);
    const reopened = await mapCall(1, 'GET', `/${map.id}`);
    expect(reopened.data.map.revision).toBe(121);
  });

  it('protects the current revision, the latest READY one and every room, match or invite reference', async () => {
    addAccount(db, 'owner_one');
    addAccount(db, 'friend_two');
    const { map } = (await mapCall(1, 'POST', '', { map: body(variant(0)) })).data;
    let base = 1;
    const save = async (b: CustomMapBody) => {
      clock += 21_000;
      const r = await mapCall(1, 'PUT', `/${map.id}`, { baseRevision: base, map: body(b) });
      expect(r.status).toBe(200);
      base = r.data.map.revision;
    };
    await save(variant(1)); // rev 2
    await save(variant(2)); // rev 3
    await save(variant(3)); // rev 4 (latest READY after this point)
    const ref = (rev: number) => `custom:${map.id}@${rev}`;
    db.sql.prepare("INSERT INTO tactics_pvp_matches (match_id,player_a,player_b,champion_a,champion_b,winner,loser,reason,created_at,finished_at,command_count,first_player,map_id) VALUES ('m1',1,2,'mage','mage',1,2,'SURRENDER',0,0,0,0,?)").run(ref(1));
    // Live references: an open lobby and a pending, unexpired invite hold their revision.
    db.sql.prepare('INSERT INTO tactics_pvp_rooms (code,player_a,created_at,expires_at,map_ref) VALUES (?,?,?,?,?)').run('ROOMCODE', 1, 0, 9e15, ref(2));
    db.sql.prepare("INSERT INTO tactics_pvp_invites (invite_id,from_user_id,to_user_id,mode,map_id,status,created_at,expires_at) VALUES ('00000000-0000-4000-8000-000000000001',1,2,'DUEL',?,'PENDING',0,9e15)").run(ref(3));
    for (let i = 4; i < 60; i++) await save(variant(i, false)); // drafts only: rev 5..60
    const kept = revisions(map.id);
    expect(kept).toEqual(expect.arrayContaining([1, 2, 3, 4, 60]));
    expect(kept).not.toContain(5); // old, unreferenced draft
    // The share code still serves the protected latest READY revision.
    const shared = await mapCall(2, 'GET', `/shared/${map.shareCode}`);
    expect(shared.data.shared.revision).toBe(4);
  });

  it('revisions inside the write window are never pruned, so pruning never refunds the rate limit', async () => {
    const { map } = (await mapCall(1, 'POST', '', { map: body(variant(0)) })).data;
    let base = 1, limited = false;
    for (let i = 1; i <= L.maxWritesPerWindow + 5 && !limited; i++) {
      clock += 1_000;
      const r = await mapCall(1, 'PUT', `/${map.id}`, { baseRevision: base, map: body(variant(i)) });
      if (r.status === 429) limited = true;
      else base = r.data.map.revision;
    }
    expect(limited).toBe(true);
    expect(revisions(map.id)).toHaveLength(L.maxWritesPerWindow); // 1 create + 29 saves, none pruned
  });

  it('deleted maps: unreferenced revisions are cleaned after the window, referenced ones survive, creations stay counted', async () => {
    const { map } = (await mapCall(1, 'POST', '', { map: body(variant(0)) })).data;
    let base = 1;
    for (let i = 1; i <= 5; i++) {
      clock += 21_000;
      base = (await mapCall(1, 'PUT', `/${map.id}`, { baseRevision: base, map: body(variant(i)) })).data.map.revision;
    }
    db.sql.prepare("INSERT INTO tactics_pvp_matches (match_id,player_a,player_b,champion_a,champion_b,winner,loser,reason,created_at,finished_at,command_count,first_player,map_id) VALUES ('m2',1,2,'mage','mage',1,2,'SURRENDER',0,0,0,0,?)").run(`custom:${map.id}@3`);
    expect((await mapCall(1, 'DELETE', `/${map.id}`)).status).toBe(200);
    clock += L.writeWindowMs + 1;
    expect((await mapCall(1, 'POST', '', { map: body(variant(9)) })).status).toBe(201); // owner write → lazy cleanup
    expect(revisions(map.id)).toEqual([3]);
    const created = db.sql.prepare('SELECT count(*) AS n FROM tactics_custom_maps WHERE owner_id = 1').get() as { n: number };
    expect(created.n).toBe(2); // the deleted map still counts toward the daily creation limit
  });
});

/* ------------------------------------------ friend invites ------------------------------------------ */

function roomsNamespace(env: { DB: Db }) {
  const rooms = new Map<string, { data: Map<string, unknown>; live: PvPMatchRoom; make(): PvPMatchRoom }>();
  return {
    rooms,
    ns: {
      idFromName: (n: string) => n,
      get: (name: unknown) => {
        const key = String(name);
        if (!rooms.has(key)) {
          const data = new Map<string, unknown>();
          const ctx = {
            storage: {
              get: async <T>(k: string) => structuredClone(data.get(k)) as T | undefined,
              put: async (k: string, v: unknown) => void data.set(k, structuredClone(v)),
              setAlarm: async () => {},
              deleteAlarm: async () => {},
            },
            blockConcurrencyWhile: <T>(fn: () => Promise<T>) => fn(),
            acceptWebSocket: () => {},
            getWebSockets: () => [],
          };
          const make = () => new PvPMatchRoom(ctx as unknown as ConstructorParameters<typeof PvPMatchRoom>[0], env as unknown as Env);
          rooms.set(key, { data, live: make(), make });
        }
        const entry = rooms.get(key)!;
        return { fetch: (r: Request) => entry.live.fetch(r) };
      },
    },
  };
}

describe('friend invites with a custom map', () => {
  async function setup() {
    const world = roomsNamespace({ DB: db });
    const env = { DB: db, PVP_ROOMS: world.ns } as unknown as Env;
    const api = async (token: string, method: string, path: string, payload?: unknown) => {
      const res = await handle(new Request(`https://api.test/api/tactics${path}${path.includes('?') ? '&' : '?'}readinessProtocol=${READINESS_PROTOCOL}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      }), env);
      return { status: res.status, data: (await res.json()) as any };
    };
    const host = addAccount(db, 'hostplayer'), guest = addAccount(db, 'guestplayer'), other = addAccount(db, 'outsider');
    for (const a of [host, guest, other]) expect((await api(a.token, 'POST', '/profile', {})).status).toBe(200);
    const pair = (x: number, y: number) => db.sql.prepare("INSERT INTO tactics_social_relationships (user_low,user_high,status,requested_by,created_at,updated_at) VALUES (?,?,'ACCEPTED',?,0,0)").run(Math.min(x, y), Math.max(x, y), x);
    pair(host.id, guest.id);
    pair(host.id, other.id);
    const created = await api(host.token, 'POST', '/maps', { map: body({ ...variant(0), name: 'Arena de amigos', ambience: 'ceremonial' }) });
    expect(created.status).toBe(201);
    return { world, api, host, guest, other, map: created.data.map };
  }

  it('the host invites a friend directly; the guest sees name, miniature and revision, then joins the frozen room', async () => {
    const { world, api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', mode: 'DUEL', customMap: { mapId: map.id, revision: 1 } });
    expect(sent.status).toBe(200);
    expect(sent.data.invite.mapId).toBe(`custom:${map.id}@1`);
    expect(sent.data.invite.customMap).toMatchObject({ name: 'Arena de amigos', revision: 1, ambience: 'ceremonial' });
    expect(sent.data.invite.customMap.layout).toHaveLength(7);
    const overview = await api(guest.token, 'GET', '/social/overview');
    const incoming = overview.data.incomingInvites ?? overview.data.invites?.incoming ?? overview.data.incoming;
    expect(JSON.stringify(incoming ?? overview.data)).toContain('Arena de amigos');
    const accepted = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(accepted.status).toBe(200);
    const code = accepted.data.code as string;
    const room = world.rooms.get(code)!.data.get('room') as Room;
    expect(room.mapId).toBe(`custom:${map.id}@1`);
    expect(room.customMap!.map.name).toBe('Arena de amigos');
    expect(db.sql.prepare('SELECT map_ref FROM tactics_pvp_rooms WHERE code = ?').get(code)).toEqual({ map_ref: `custom:${map.id}@1` });
    // What the guest's lobby receives before «Listo».
    const view = await api(guest.token, 'POST', '/pvp/join', { code, heroId: 'mage' });
    expect(view.data.customMap).toMatchObject({ name: 'Arena de amigos', revision: 1 });
    // «Listo» still names the exact revision; the host changing the map resets it.
    for (const m of room.members) m.offlineAt = null;
    world.rooms.get(code)!.data.set('room', room);
    world.rooms.get(code)!.live = world.rooms.get(code)!.make();
    expect((await api(guest.token, 'POST', '/pvp/ready', { code, heroId: 'mage' })).data.error.code).toBe('MAP_CHANGED');
    expect((await api(guest.token, 'POST', '/pvp/ready', { code, heroId: 'mage', mapRef: room.mapId })).status).toBe(200);
    await api(host.token, 'POST', '/pvp/map', { code, mapId: 'broken_bridge' });
    const after = world.rooms.get(code)!.data.get('room') as Room;
    expect(after.members.map((m) => m.ready)).toEqual([false, false]);
    expect(db.sql.prepare('SELECT map_ref FROM tactics_pvp_rooms WHERE code = ?').get(code)).toEqual({ map_ref: null });
  });

  it('authority: a foreign map without its code is refused; with the code it works; a forged definition is ignored', async () => {
    const { api, other, map } = await setup();
    const forged = { ref: `custom:${map.id}@1`, name: 'x', revision: 1, map: {}, pvp: {} };
    expect((await api(other.token, 'POST', '/social/invites', { username: 'hostplayer', customMap: { mapId: map.id, revision: 1 }, customMapDef: forged })).status).toBe(400);
    expect((await api(other.token, 'POST', '/social/invites', { username: 'hostplayer', mode: 'DOMINION', customMap: { code: map.shareCode, revision: 1 } })).status).toBe(400);
    const ok = await api(other.token, 'POST', '/social/invites', { username: 'hostplayer', customMap: { code: map.shareCode, revision: 1 } });
    expect(ok.status).toBe(200);
    expect(ok.data.invite.mode).toBe('DUEL');
  });

  it('accepting after the source map was deleted fails cleanly (no room on a vanished map)', async () => {
    const { api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    expect((await api(host.token, 'DELETE', `/maps/${map.id}`)).status).toBe(200);
    const accepted = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(accepted.status).toBe(409);
  });
});

/* ------------------------------------------ online ambience ------------------------------------------ */

describe('custom ambience online (presentation only)', () => {
  it('the started match carries the frozen ambience for both seats and after a restart; rules id unchanged', async () => {
    const world = roomsNamespace({ DB: db });
    const env = { DB: db, PVP_ROOMS: world.ns } as unknown as Env;
    const api = async (token: string, path: string, payload: unknown) => {
      const res = await handle(new Request(`https://api.test/api/tactics${path}?readinessProtocol=${READINESS_PROTOCOL}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }), env);
      return (await res.json()) as any;
    };
    const a = addAccount(db, 'amb_a'), b = addAccount(db, 'amb_b');
    for (const p of [a, b]) await api(p.token, '/profile', {});
    const saved = await api(a.token, '/maps', { map: body({ ...variant(0), ambience: 'fractured' }) });
    const created = await api(a.token, '/pvp/create', { heroId: 'mage', customMap: { mapId: saved.map.id, revision: 1 } });
    const code = created.code as string;
    await api(b.token, '/pvp/join', { code, heroId: 'mage' });
    const entry = world.rooms.get(code)!;
    const room = entry.data.get('room') as Room;
    for (const m of room.members) m.offlineAt = null;
    entry.data.set('room', room);
    entry.live = entry.make();
    await api(a.token, '/pvp/ready', { code, heroId: 'mage', mapRef: room.mapId });
    await api(b.token, '/pvp/ready', { code, heroId: 'mage', mapRef: room.mapId });
    const game = (entry.data.get('room') as Room).game!;
    expect(game.scenarioId).toBe('private_duel');
    expect(game.mapAmbience).toBe('fractured');
    for (const seat of [0, 1] as const) expect(duelView(game, seat).mapAmbience).toBe('fractured');
    entry.live = entry.make(); // reconnect / DO restart: the snapshot is the source
    expect(((entry.data.get('room') as Room).game!).mapAmbience).toBe('fractured');
    // Renderer mapping: custom ambience dresses the board; official PvP and Story are untouched.
    expect(presentationSceneId(game)).toBe('custom_map:fractured');
    expect(battlefieldStyle(presentationSceneId(game))).toBe('fractured');
    expect(encounterIdentity(presentationSceneId(game)).theme).toBe('fracture');
    expect(presentationSceneId({ scenarioId: 'private_duel' })).toBe('private_duel');
    expect(presentationSceneId({ scenarioId: 'w2_e03' })).toBe('w2_e03');
    expect(presentationSceneId({ scenarioId: 'private_duel', mapAmbience: 'evil<script>' })).toBe('private_duel');
  });

  it('lava keeps its painted surface on any board that contains it (custom maps included)', () => {
    const lava = paintTiles(blankCustomMap(), [{ x: 0, y: 3 }], 'L');
    const state = createBattle(customMapScenario(lava, 'mage'), DEFAULT_CONTENT, 1).state;
    expect(sceneAssetIds(state)).toContain('infernal_lava');
    const plain = createBattle(customMapScenario(blankCustomMap(), 'mage'), DEFAULT_CONTENT, 1).state;
    expect(sceneAssetIds(plain)).not.toContain('infernal_lava');
  });
});
