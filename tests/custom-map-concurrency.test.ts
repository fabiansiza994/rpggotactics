/* eslint-disable @typescript-eslint/no-explicit-any -- interleaving wrappers and JSON views. */
/**
 * P1 remediation (independent review): a revision must be validated AND reserved atomically with
 * respect to retention pruning. Interleavings are forced exactly like the reviewer's reproduction:
 * a save that prunes runs right before (or right after) the reserving statement executes.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handle } from '../server/src/index';
import { PvPMatchRoom, type Room } from '../server/src/pvp';
import type { Env } from '../server/src/db';
import { addAccount, memoryD1 } from './support/d1';
import { blankCustomMap, paintTiles, serializeCustomMap, type CustomMapBody } from '../src/game/maps/custom-map';
import { CUSTOM_MAP_LIMITS as L } from '../src/game/maps/limits';
import { READINESS_PROTOCOL } from '../src/protocol/battleReadiness';

type Db = ReturnType<typeof memoryD1>;
let db: Db;
let time = 2_000_000_000_000;
beforeEach(() => {
  db = memoryD1({ legacyProfiles: true });
  for (const f of ['0004_pvp.sql', '0005_pvp_dominion.sql', '0006_pvp_maps.sql', '0009_tactics_social.sql', '0010_pvp_room_started.sql', '0019_tactics_pvp_history.sql', '0041_tactics_custom_maps.sql'])
    db.sql.exec(readFileSync(new URL(`../server/migrations/${f}`, import.meta.url), 'utf8'));
  time += 86_400_000;
  vi.spyOn(Date, 'now').mockImplementation(() => time);
});
afterEach(() => vi.restoreAllMocks());

const body = (b: CustomMapBody) => JSON.parse(serializeCustomMap(b));
const variant = (i: number): CustomMapBody => ({ ...paintTiles(blankCustomMap(), [{ x: i % 9, y: 3 }], i % 2 ? 'C' : 'A'), description: `v${i}` });
const hasRevision = (id: string, rev: number) => !!db.sql.prepare('SELECT 1 n FROM tactics_custom_map_revisions WHERE map_id = ? AND revision = ?').get(id, rev);

function roomsNamespace() {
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
            storage: { get: async <T>(k: string) => structuredClone(data.get(k)) as T | undefined, put: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), setAlarm: async () => {}, deleteAlarm: async () => {} },
            blockConcurrencyWhile: <T>(fn: () => Promise<T>) => fn(),
            acceptWebSocket: () => {},
            getWebSockets: () => [],
          };
          const make = () => new PvPMatchRoom(ctx as unknown as ConstructorParameters<typeof PvPMatchRoom>[0], { DB: db } as unknown as Env);
          rooms.set(key, { data, live: make(), make });
        }
        const entry = rooms.get(key)!;
        return { fetch: (r: Request) => entry.live.fetch(r) };
      },
    },
  };
}

async function setup() {
  const world = roomsNamespace();
  const env = { DB: db, PVP_ROOMS: world.ns } as unknown as Env;
  const api = async (token: string, method: string, path: string, payload?: unknown) => {
    const res = await handle(new Request(`https://api.test/api/tactics${path}${path.includes('?') ? '&' : '?'}readinessProtocol=${READINESS_PROTOCOL}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: payload === undefined ? undefined : JSON.stringify(payload),
    }), env);
    return { status: res.status, data: (await res.json()) as any };
  };
  const host = addAccount(db, 'hostplayer'), guest = addAccount(db, 'guestplayer');
  for (const a of [host, guest]) expect((await api(a.token, 'POST', '/profile', {})).status).toBe(200);
  db.sql.prepare("INSERT INTO tactics_social_relationships (user_low,user_high,status,requested_by,created_at,updated_at) VALUES (?,?,'ACCEPTED',?,0,0)").run(host.id, guest.id, host.id);
  const created = await api(host.token, 'POST', '/maps', { map: body({ ...variant(0), name: 'Arena de carrera' }) });
  expect(created.status).toBe(201);
  const map = created.data.map;
  let base = 1;
  /** A save that (after the write window) prunes everything older than the latest 20. */
  const edit = async (advance = true) => {
    if (advance) time += L.writeWindowMs + 1;
    const r = await api(host.token, 'PUT', `/maps/${map.id}`, { baseRevision: base, map: body({ ...variant(base), name: `Race ${base}` }) });
    expect(r.status).toBe(200);
    base = r.data.map.revision;
  };
  while (base < 20) await edit();
  expect(hasRevision(map.id, 1)).toBe(true);
  /** Runs `hook` right before or right after the first statement whose SQL contains `marker`. */
  const interleave = (marker: string, when: 'before' | 'after', hook: () => Promise<void>) => {
    const original = db.prepare.bind(db);
    let done = false;
    db.prepare = (sql: string) => {
      const stmt = original(sql);
      if (!sql.includes(marker)) return stmt;
      const wrap = (bound: any): any => ({
        ...bound,
        bind: (...args: any[]) => wrap(bound.bind(...args)),
        run: async () => {
          if (!done && when === 'before') { done = true; await hook(); }
          const r = await bound.run();
          if (!done && when === 'after') { done = true; await hook(); }
          return r;
        },
        first: async () => {
          if (!done && when === 'before') { done = true; await hook(); }
          const r = await bound.first();
          if (!done && when === 'after') { done = true; await hook(); }
          return r;
        },
      });
      return wrap(stmt);
    };
    return () => { db.prepare = original; return done; };
  };
  /** A save one minute later: inside a pending invite's 3-minute life, outside nothing else. */
  const quickEdit = async () => { time += 60_000; await edit(false); };
  return { world, api, host, guest, map, edit, quickEdit, interleave, base: () => base };
}

describe('P1: invitation revision reservation is atomic with pruning', () => {
  it('reviewer reproduction — pruning wins: the invite is refused cleanly (no 200, no row), never a dangling invite', async () => {
    const { api, host, map, edit, interleave } = await setup();
    const restore = interleave('INSERT INTO tactics_pvp_invites', 'before', () => edit(false));
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    expect(restore()).toBe(true);
    expect(hasRevision(map.id, 1)).toBe(false); // pruning really won the race
    expect(sent.status).toBe(409);
    expect(sent.data.error.code).toBe('CUSTOM_MAP_UNAVAILABLE');
    expect(db.sql.prepare('SELECT count(*) AS n FROM tactics_pvp_invites').get()).toEqual({ n: 0 });
    // The map is alive: choosing it again (its current revision) works end to end.
    const retry = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 21 } });
    expect(retry.status).toBe(200);
  });

  it('the invite wins: its exact revision survives the prune and the guest accepts into the frozen room', async () => {
    const { world, api, host, guest, map, edit, quickEdit, interleave } = await setup();
    const restore = interleave('INSERT INTO tactics_pvp_invites', 'after', () => edit(false));
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    expect(restore()).toBe(true);
    expect(sent.status).toBe(200);
    expect(sent.data.invite.mapId).toBe(`custom:${map.id}@1`); // exactly the selected revision
    expect(hasRevision(map.id, 1)).toBe(true);
    await quickEdit(); // later saves keep respecting the pending invite
    expect(hasRevision(map.id, 1)).toBe(true);
    const accepted = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(accepted.status).toBe(200);
    const room = world.rooms.get(accepted.data.code)!.data.get('room') as Room;
    expect(room.mapId).toBe(`custom:${map.id}@1`);
    expect(db.sql.prepare('SELECT map_ref FROM tactics_pvp_rooms WHERE code = ?').get(accepted.data.code)).toEqual({ map_ref: `custom:${map.id}@1` });
  });

  it('accept races a prune between the claim and the room reservation: the accepted invite keeps the revision', async () => {
    const { api, host, guest, map, edit, interleave } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    // The prune lands right after the claim, before the room reserves (no artificial delay).
    const restore = interleave("SET status = 'ACCEPTED'", 'after', () => edit(false));
    const accepted = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(restore()).toBe(true);
    expect(accepted.status).toBe(200);
    expect(hasRevision(map.id, 1)).toBe(true);
  });

  it('invite → room → match: the revision stays reserved through the whole transition and is never re-pointed', async () => {
    const { world, api, host, guest, map, edit } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    const code = (await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).data.code;
    const entry = world.rooms.get(code)!;
    const room = entry.data.get('room') as Room;
    for (const m of room.members) m.offlineAt = null;
    entry.data.set('room', room);
    entry.live = entry.make();
    for (const a of [host, guest]) expect((await api(a.token, 'POST', '/pvp/ready', { code, heroId: 'mage', mapRef: room.mapId })).status).toBe(200);
    // Mark the invite closed and let the lobby expiry pass: the RUNNING match still holds the room reservation.
    db.sql.prepare("UPDATE tactics_pvp_invites SET status = 'CANCELLED'").run();
    time += 2 * 3600_000;
    await edit();
    expect(hasRevision(map.id, 1)).toBe(true);
    expect((entry.data.get('room') as Room).game!.mapId).toBe(`custom:${map.id}@1`);
  });

  it.each(['reject', 'cancel', 'expire'] as const)('a %s invite releases its reservation (retention resumes)', async (how) => {
    const { api, host, guest, map, quickEdit } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    await quickEdit();
    expect(hasRevision(map.id, 1)).toBe(true); // protected while pending
    if (how === 'reject') expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/reject`)).status).toBe(200);
    if (how === 'cancel') expect((await api(host.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/cancel`)).status).toBe(200);
    if (how === 'expire') time += 3 * 60_000; // still PENDING in the table, but past its expiry
    await quickEdit();
    expect(hasRevision(map.id, 1)).toBe(false);
  });

  it('partial failure: a room row whose Durable Object never saved holds the revision only until its lobby expires', async () => {
    const { map, edit } = await setup();
    db.sql.prepare('INSERT INTO tactics_pvp_rooms (code,player_a,created_at,expires_at,map_ref) VALUES (?,?,?,?,?)').run('ORPHANRM', 1, time, time + 30 * 60_000, `custom:${map.id}@1`);
    await edit();
    expect(hasRevision(map.id, 1)).toBe(true);
    time += 31 * 60_000;
    await edit();
    expect(hasRevision(map.id, 1)).toBe(false);
  });

  it('retry after a failed room opening: the invite is cancelled (released) and a fresh invite works', async () => {
    const { api, host, guest, map, base } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: base() } });
    // The host fills the authored-room quota, so opening the invite room fails on accept.
    for (let i = 0; i < 3; i++) db.sql.prepare('INSERT INTO tactics_pvp_rooms (code,player_a,created_at,expires_at) VALUES (?,?,?,?)').run(`QUOTA00${i}`, host.id, time, time + 3600_000);
    const failed = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(failed.status).toBe(409);
    expect(db.sql.prepare('SELECT status FROM tactics_pvp_invites').get()).toEqual({ status: 'CANCELLED' });
    db.sql.prepare("DELETE FROM tactics_pvp_rooms WHERE code LIKE 'QUOTA%'").run();
    const again = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: base() } });
    expect(again.status).toBe(200);
    const ok = await api(guest.token, 'POST', `/social/invites/${again.data.invite.inviteId}/accept`);
    expect(ok.status).toBe(200);
    // Idempotent accept: the same room code again, no second room.
    const repeat = await api(guest.token, 'POST', `/social/invites/${again.data.invite.inviteId}/accept`);
    expect(repeat.data.code).toBe(ok.data.code);
  });

  it('explicit map deletion: a pending invite keeps the revision row, but accepting is refused per the deletion rule', async () => {
    const { api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    expect((await api(host.token, 'DELETE', `/maps/${map.id}`)).status).toBe(200);
    expect(hasRevision(map.id, 1)).toBe(true);
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(409);
  });

  it('write limits are unchanged: reservations never refund or bypass the map write rate limit', async () => {
    const { api, host, map, base } = await setup();
    let b = base(), limited = false;
    for (let i = 0; i < L.maxWritesPerWindow + 2 && !limited; i++) {
      time += 1_000;
      const r = await api(host.token, 'PUT', `/maps/${map.id}`, { baseRevision: b, map: body({ ...variant(100 + i), name: `Burst ${i}` }) });
      if (r.status === 429) limited = true;
      else b = r.data.map.revision;
    }
    expect(limited).toBe(true);
  });
});

describe('P1: room admission reserves its revision atomically too', () => {
  it('reviewer room reproduction — pruning wins before the room reservation: creation is refused cleanly', async () => {
    const { world, api, host, map, edit, interleave } = await setup();
    const restore = interleave('INSERT INTO tactics_pvp_rooms', 'before', () => edit(false));
    const created = await api(host.token, 'POST', '/pvp/create', { heroId: 'mage', customMap: { mapId: map.id, revision: 1 } });
    expect(restore()).toBe(true);
    expect(hasRevision(map.id, 1)).toBe(false);
    expect(created.status).toBe(409);
    expect(created.data.error.code).toBe('CUSTOM_MAP_UNAVAILABLE');
    expect(db.sql.prepare('SELECT count(*) AS n FROM tactics_pvp_rooms').get()).toEqual({ n: 0 });
    expect([...world.rooms.values()].every((r) => !r.data.get('room'))).toBe(true);
  });

  it('the room wins: its revision (history reference and name) survives the prune', async () => {
    const { api, host, map, edit, interleave } = await setup();
    const restore = interleave('INSERT INTO tactics_pvp_rooms', 'after', () => edit(false));
    const created = await api(host.token, 'POST', '/pvp/create', { heroId: 'mage', customMap: { mapId: map.id, revision: 1 } });
    expect(restore()).toBe(true);
    expect(created.status).toBe(200);
    expect(hasRevision(map.id, 1)).toBe(true);
    expect(db.sql.prepare('SELECT map_ref FROM tactics_pvp_rooms WHERE code = ?').get(created.data.code)).toEqual({ map_ref: `custom:${map.id}@1` });
  });

  it('a lobby map change to a pruned revision is refused and keeps the current map', async () => {
    const { world, api, host, guest, map, edit, interleave, base } = await setup();
    const current = base();
    const created = await api(host.token, 'POST', '/pvp/create', { heroId: 'mage', customMap: { mapId: map.id, revision: current } });
    const code = created.data.code;
    expect((await api(guest.token, 'POST', '/pvp/join', { code, heroId: 'mage' })).status).toBe(200);
    const restore = interleave('UPDATE tactics_pvp_rooms SET map_ref=? WHERE code=? AND', 'before', () => edit(false));
    const changed = await api(host.token, 'POST', '/pvp/map', { code, customMap: { mapId: map.id, revision: 1 } });
    expect(restore()).toBe(true);
    expect(changed.status).toBe(409);
    expect((world.rooms.get(code)!.data.get('room') as Room).mapId).toBe(`custom:${map.id}@${current}`);
    expect(db.sql.prepare('SELECT map_ref FROM tactics_pvp_rooms WHERE code = ?').get(code)).toEqual({ map_ref: `custom:${map.id}@${current}` });
  });
});

describe('invitation lifecycle: bounded reservations and idempotent room recovery', () => {
  /** Makes the next Durable Object call to `path` fail: after it ran (lost response) or before. */
  const breakNext = (world: ReturnType<typeof roomsNamespace>, path: string, when: 'lost-after' | 'before') => {
    const original = world.ns.get.bind(world.ns);
    let broken = false;
    world.ns.get = (name: unknown) => {
      const target = original(name);
      return {
        fetch: async (r: Request) => {
          const hit = !broken && new URL(r.url).pathname === path;
          if (hit && when === 'before') { broken = true; throw Error('injected failure before ' + path); }
          const res = await target.fetch(r);
          if (hit && when === 'lost-after') { broken = true; throw Error('injected lost response of ' + path); }
          return res;
        },
      };
    };
  };
  const invites = () => db.sql.prepare('SELECT status, room_code FROM tactics_pvp_invites').all() as { status: string; room_code: string | null }[];
  const roomRows = () => db.sql.prepare('SELECT code, player_a, player_b FROM tactics_pvp_rooms').all() as { code: string; player_a: number; player_b: number | null }[];

  it('reviewer reproduction A — an accepted invite whose room expired unstarted stops pinning the revision (no social traffic needed)', async () => {
    const { api, host, guest, map, edit } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(200);
    time += 2 * 86_400_000;
    await edit(false);
    expect(hasRevision(map.id, 1)).toBe(false);
  });

  it('reviewer reproduction B — lost response after the room persisted: 503 (retryable), then the retry recovers the REAL code', async () => {
    const { world, api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    breakNext(world, '/create', 'lost-after');
    const failed = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(failed.status).toBe(503);
    expect(failed.data.error.code).toBe('INVITE_ROOM_RETRY');
    const [claim] = invites();
    expect(claim).toMatchObject({ status: 'ACCEPTED' });
    expect(claim!.room_code).toMatch(/^[A-Z2-9]{8}$/);
    const retry = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(retry.status).toBe(200);
    expect(retry.data.code).toBe(claim!.room_code);
    expect(roomRows()).toEqual([{ code: claim!.room_code, player_a: host.id, player_b: guest.id }]);
    const room = world.rooms.get(claim!.room_code!)!.data.get('room') as Room;
    expect(room.members).toHaveLength(2);
    expect(room.mapId).toBe(`custom:${map.id}@1`); // exactly the selected revision
    // A further retry is a pure read: same code, still one room.
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).data.code).toBe(claim!.room_code);
    expect(roomRows()).toHaveLength(1);
  });

  it('lost response after the guest joined: the retry returns the same room without touching it', async () => {
    const { world, api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    breakNext(world, '/join', 'lost-after');
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(503);
    const retry = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(retry.status).toBe(200);
    expect(roomRows()).toEqual([{ code: retry.data.code, player_a: host.id, player_b: guest.id }]);
  });

  it('failure before anything persisted: the retry inside the window opens the room once', async () => {
    const { world, api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    breakNext(world, '/create', 'before');
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(503);
    expect(roomRows()).toEqual([]);
    time += 60_000;
    const retry = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(retry.status).toBe(200);
    expect(roomRows()).toEqual([{ code: invites()[0]!.room_code, player_a: host.id, player_b: guest.id }]);
  });

  it('no room and the recovery window is over: explicit 410, the claim is closed and its reservation released', async () => {
    const { world, api, host, guest, map, edit } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    breakNext(world, '/create', 'before');
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(503);
    time += 6 * 60_000;
    const late = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(late.status).toBe(410);
    expect(invites()[0]!.status).toBe('CANCELLED');
    expect(roomRows()).toEqual([]);
    await edit(false);
    expect(hasRevision(map.id, 1)).toBe(false);
  });

  it('expired lobby: a later retry fails explicitly (410) and never re-creates a second room', async () => {
    const { api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(200);
    time += 31 * 60_000;
    const retry = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(retry.status).toBe(410);
    expect(retry.data.code).toBeUndefined();
    expect(roomRows()).toHaveLength(1);
  });

  it('concurrent accepts: one room, one code for both answers', async () => {
    const { api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    const path = `/social/invites/${sent.data.invite.inviteId}/accept`;
    const [a, b] = await Promise.all([api(guest.token, 'POST', path), api(guest.token, 'POST', path)]);
    const ok = [a, b].filter((r) => r.status === 200);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const r of [a, b]) expect(r.status === 200 ? typeof r.data.code === 'string' : true).toBe(true);
    expect(new Set(ok.map((r) => r.data.code)).size).toBe(1);
    expect(roomRows()).toEqual([{ code: ok[0]!.data.code, player_a: host.id, player_b: guest.id }]);
  });

  it('never recovers a room of other participants, and a legacy claim without a code is closed (never 200 + null)', async () => {
    const { api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    const ok = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    const intruder = addAccount(db, 'intruder');
    db.sql.prepare('UPDATE tactics_pvp_rooms SET player_b = ? WHERE code = ?').run(intruder.id, ok.data.code);
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(409);
    db.sql.prepare("UPDATE tactics_pvp_invites SET room_code = NULL").run();
    const legacy = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(legacy.status).toBe(410);
    expect(legacy.data.code).toBeUndefined();
  });

  it('transition protection: claim → room → (window over) the live lobby keeps the revision; its expiry releases it', async () => {
    const { api, host, guest, map, edit } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(200);
    time += 6 * 60_000; // accept window over; the 30-minute lobby is still open
    await edit(false);
    expect(hasRevision(map.id, 1)).toBe(true);
    time += 25 * 60_000; // lobby expired, never started
    await edit(false);
    expect(hasRevision(map.id, 1)).toBe(false);
  });

  it('official-map invites recover the same way (lost response → same real code, one room)', async () => {
    const { world, api, host, guest } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', mode: 'DUEL', mapId: 'broken_bridge' });
    expect(sent.status).toBe(200);
    breakNext(world, '/create', 'lost-after');
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(503);
    const retry = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(retry.status).toBe(200);
    expect(roomRows()).toEqual([{ code: retry.data.code, player_a: host.id, player_b: guest.id }]);
    expect((world.rooms.get(retry.data.code)!.data.get('room') as Room).mapId).toBe('broken_bridge');
  });
});

describe('invite recovery verifies the exact identity inside the room', () => {
  /** Next DO call to `path`: lose its response after it ran, or run `hook` right before it. */
  const onNext = (world: ReturnType<typeof roomsNamespace>, path: string, mode: 'lose' | { before: () => Promise<void> }) => {
    const original = world.ns.get.bind(world.ns);
    let used = false;
    world.ns.get = (name: unknown) => {
      const target = original(name);
      return {
        fetch: async (r: Request) => {
          const hit = !used && new URL(r.url).pathname === path;
          if (hit) used = true;
          if (hit && mode !== 'lose') await mode.before();
          const res = await target.fetch(r);
          if (hit && mode === 'lose') throw Error('injected lost response of ' + path);
          return res;
        },
      };
    };
    return () => { world.ns.get = original; };
  };
  const rooms = () => db.sql.prepare('SELECT code, player_a, player_b, map_ref FROM tactics_pvp_rooms').all() as any[];

  it('lost /create, then the host switches to revision 2: the retry is a 409, the room and its new map stay intact', async () => {
    const { world, api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    const restore = onNext(world, '/create', 'lose');
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(503);
    restore();
    const code = (db.sql.prepare('SELECT room_code FROM tactics_pvp_invites').get() as { room_code: string }).room_code;
    expect((await api(host.token, 'POST', '/pvp/map', { code, customMap: { mapId: map.id, revision: 2 } })).status).toBe(200);
    const retry = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(retry.status).toBe(409);
    expect(retry.data.error.code).toBe('INVITE_MAP_CHANGED');
    expect(retry.data.code).toBeUndefined();
    const room = world.rooms.get(code)!.data.get('room') as Room;
    expect(room.mapId).toBe(`custom:${map.id}@2`); // the host's change is kept
    expect(room.members.map((m) => m.id)).toEqual([host.id]); // guest NOT admitted into another arena
    expect(rooms()).toEqual([{ code, player_a: host.id, player_b: null, map_ref: `custom:${map.id}@2` }]);
    expect((db.sql.prepare('SELECT status FROM tactics_pvp_invites').get() as any).status).toBe('CANCELLED');
    // Further retries stay explicit, never a 200.
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(409);
  });

  it('lost /join (guest already in), then a map change: 409, the guest is NOT expelled and keeps normal access', async () => {
    const { world, api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    const restore = onNext(world, '/join', 'lose');
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(503);
    restore();
    const code = (db.sql.prepare('SELECT room_code FROM tactics_pvp_invites').get() as { room_code: string }).room_code;
    expect((await api(host.token, 'POST', '/pvp/map', { code, customMap: { mapId: map.id, revision: 2 } })).status).toBe(200);
    const retry = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect(retry.status).toBe(409);
    expect(retry.data.error.code).toBe('INVITE_MAP_CHANGED');
    const room = world.rooms.get(code)!.data.get('room') as Room;
    expect(room.members.map((m) => m.id)).toEqual([host.id, guest.id]);
    expect(room.mapId).toBe(`custom:${map.id}@2`);
    // Ordinary navigation/reconnection of a member is not an invite recovery: still allowed.
    const view = await api(guest.token, 'POST', '/pvp/join', { code, heroId: 'mage' });
    expect(view.status).toBe(200);
    expect(view.data.customMap.revision).toBe(2);
    expect(rooms()).toHaveLength(1);
  });

  it('normal recovery without a map change still returns the real code (idempotent)', async () => {
    const { world, api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    const restore = onNext(world, '/join', 'lose');
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(503);
    restore();
    const first = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    const second = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.data.code).toBe(first.data.code);
    expect(rooms()).toEqual([{ code: first.data.code, player_a: host.id, player_b: guest.id, map_ref: `custom:${map.id}@1` }]);
  });

  it('a map change racing the recovery (between its create and join) is caught by the room itself', async () => {
    const { world, api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    const lose = onNext(world, '/create', 'lose');
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(503);
    lose();
    const code = (db.sql.prepare('SELECT room_code FROM tactics_pvp_invites').get() as { room_code: string }).room_code;
    const race = onNext(world, '/join', { before: async () => { expect((await api(host.token, 'POST', '/pvp/map', { code, customMap: { mapId: map.id, revision: 2 } })).status).toBe(200); } });
    const retry = await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`);
    race();
    expect(retry.status).toBe(409);
    expect((world.rooms.get(code)!.data.get('room') as Room).members.map((m) => m.id)).toEqual([host.id]);
  });

  it('official map and mode mismatches are refused the same way', async () => {
    const { world, api, host, guest } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', mode: 'DUEL', mapId: 'broken_bridge' });
    const lose = onNext(world, '/create', 'lose');
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).status).toBe(503);
    lose();
    const code = (db.sql.prepare('SELECT room_code FROM tactics_pvp_invites').get() as { room_code: string }).room_code;
    expect((await api(host.token, 'POST', '/pvp/map', { code, mapId: 'classic' })).status).toBe(200);
    expect((await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).data.error.code).toBe('INVITE_MAP_CHANGED');
    // Mode: a second invite whose room reports another mode.
    db.sql.prepare("DELETE FROM tactics_pvp_rooms").run();
    const sent2 = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', mode: 'DUEL', mapId: 'broken_bridge' });
    const lose2 = onNext(world, '/create', 'lose');
    expect((await api(guest.token, 'POST', `/social/invites/${sent2.data.invite.inviteId}/accept`)).status).toBe(503);
    lose2();
    const code2 = (db.sql.prepare("SELECT room_code FROM tactics_pvp_invites WHERE status = 'ACCEPTED'").get() as { room_code: string }).room_code;
    const entry = world.rooms.get(code2)!;
    const stored = entry.data.get('room') as Room;
    stored.mode = 'DOMINION';
    entry.data.set('room', stored);
    entry.live = entry.make();
    expect((await api(guest.token, 'POST', `/social/invites/${sent2.data.invite.inviteId}/accept`)).data.error.code).toBe('INVITE_MAP_CHANGED');
  });

  it('a legitimate map change after a normal accept works, resets «Listo», and a client cannot forge an expected identity', async () => {
    const { world, api, host, guest, map } = await setup();
    const sent = await api(host.token, 'POST', '/social/invites', { username: 'guestplayer', customMap: { mapId: map.id, revision: 1 } });
    const code = (await api(guest.token, 'POST', `/social/invites/${sent.data.invite.inviteId}/accept`)).data.code;
    const entry = world.rooms.get(code)!;
    const room = entry.data.get('room') as Room;
    for (const m of room.members) m.offlineAt = null;
    entry.data.set('room', room);
    entry.live = entry.make();
    expect((await api(guest.token, 'POST', '/pvp/ready', { code, heroId: 'mage', mapRef: room.mapId })).status).toBe(200);
    expect((await api(host.token, 'POST', '/pvp/map', { code, customMap: { mapId: map.id, revision: 2 } })).status).toBe(200);
    expect((entry.data.get('room') as Room).members.map((m) => m.ready)).toEqual([false, false]);
    // inviteExpect is server-internal: a client-sent one is stripped and has no effect.
    const nav = await api(guest.token, 'POST', '/pvp/join', { code, heroId: 'mage', inviteExpect: { mode: 'DOMINION', mapId: 'nope' } });
    expect(nav.status).toBe(200);
  });
});
