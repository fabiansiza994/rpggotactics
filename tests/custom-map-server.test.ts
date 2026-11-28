/* eslint-disable @typescript-eslint/no-explicit-any -- JSON responses are asserted structurally. */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { handle } from '../server/src/index';
import { customMapRoute, resolvePlayableMap, newShareCode, SHARE_CODE_PATTERN, type CustomMapDeps } from '../server/src/customMaps';
import type { Env } from '../server/src/db';
import { addAccount, memoryD1 } from './support/d1';
import { blankCustomMap, paintTiles, serializeCustomMap, type CustomMapBody } from '../src/game/maps/custom-map';
import { CUSTOM_MAP_LIMITS } from '../src/game/maps/limits';
import { pvpMap } from '../src/game/pvp/maps';

type Db = ReturnType<typeof memoryD1>;
let db: Db, env: Env, alice: { id: number; token: string }, bob: { id: number; token: string };
let clock = 1_800_000_000_000;
const deps: CustomMapDeps = { now: () => clock, random: (n) => crypto.getRandomValues(new Uint8Array(n)) };

beforeEach(() => {
  db = memoryD1();
  // 0041 also indexes/extends the PvP and social tables it protects revisions for.
  for (const f of ['0004_pvp.sql', '0006_pvp_maps.sql', '0009_tactics_social.sql', '0010_pvp_room_started.sql', '0041_tactics_custom_maps.sql'])
    db.sql.exec(readFileSync(new URL(`../server/migrations/${f}`, import.meta.url), 'utf8'));
  env = { DB: db } as unknown as Env;
  alice = addAccount(db, 'alice');
  bob = addAccount(db, 'bob');
  clock += 3_600_000;
});

const body = (b: CustomMapBody = blankCustomMap()) => JSON.parse(serializeCustomMap(b));
/** Direct route (deterministic clock). */
async function call(user: { id: number }, method: string, path: string, payload?: unknown) {
  const res = await customMapRoute(
    new Request('https://local.test/api/tactics/maps' + path, { method, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) }),
    env,
    { userId: user.id },
    deps,
  );
  return { status: res!.status, data: (await res!.json()) as any };
}
const create = async (user = alice, map = body()) => call(user, 'POST', '', { map });

describe('custom maps API: auth and routing', () => {
  it('requires a session through the real Worker router and never shadows other routes', async () => {
    const anon = await handle(new Request('https://local.test/api/tactics/maps'), env);
    expect(anon.status).toBe(401);
    const signed = await handle(new Request('https://local.test/api/tactics/maps', { headers: { Authorization: `Bearer ${alice.token}` } }), env);
    expect(signed.status).toBe(200);
    expect(((await signed.json()) as any).maps).toEqual([]);
    expect(await customMapRoute(new Request('https://local.test/api/tactics/pvp/create'), env, { userId: alice.id })).toBeNull();
  });
});

describe('custom maps API: create, edit, duplicate, delete', () => {
  it('creates READY and DRAFT maps with a server-computed status', async () => {
    const ready = await create();
    expect(ready.status).toBe(201);
    expect(ready.data.map).toMatchObject({ revision: 1, status: 'READY' });
    expect(ready.data.map.id).toMatch(/^map_/);
    expect(ready.data.map.shareCode).toMatch(SHARE_CODE_PATTERN);
    const draft = await create(alice, body({ ...blankCustomMap(), spawns: { A: [], B: [] } }));
    expect(draft.data.map.status).toBe('DRAFT');
    // Status sent by the client is not even part of the schema.
    expect((await call(alice, 'POST', '', { map: { ...body(), status: 'READY' } })).status).toBe(400);
  });

  it('rejects structurally invalid, oversized and malicious payloads', async () => {
    expect((await call(alice, 'POST', '', { map: { ...body(), onLoad: 'fetch()' } })).status).toBe(400);
    expect((await call(alice, 'POST', '', { map: { ...body(), name: 'ver www.evil.example' } })).status).toBe(400);
    const res = await customMapRoute(new Request('https://local.test/api/tactics/maps', { method: 'POST', body: 'x'.repeat(9000) }), env, { userId: alice.id }, deps);
    expect(res!.status).toBe(400);
    expect((await call(alice, 'POST', '', 'not an object')).status).toBe(400);
  });

  it('saves new immutable revisions with optimistic concurrency', async () => {
    const { map } = (await create()).data;
    const edited = paintTiles(blankCustomMap(), [{ x: 1, y: 3 }], 'C');
    const saved = await call(alice, 'PUT', `/${map.id}`, { baseRevision: 1, map: body(edited) });
    expect(saved.status).toBe(200);
    expect(saved.data.map.revision).toBe(2);
    // Stale base → conflict, nothing written.
    const stale = await call(alice, 'PUT', `/${map.id}`, { baseRevision: 1, map: body(paintTiles(edited, [{ x: 2, y: 3 }], 'C')) });
    expect(stale.status).toBe(409);
    expect(stale.data.error.currentRevision).toBe(2);
    // Same body twice → no new revision.
    const same = await call(alice, 'PUT', `/${map.id}`, { baseRevision: 2, map: body(edited) });
    expect(same.data).toMatchObject({ unchanged: true, map: { revision: 2 } });
    // Revision 1 is still intact (immutable).
    const r1 = db.sql.prepare('SELECT body FROM tactics_custom_map_revisions WHERE map_id = ? AND revision = 1').get(map.id) as { body: string };
    expect(JSON.parse(r1.body).layout[3]).toBe('.........');
  });

  it('two concurrent saves on the same base: exactly one wins', async () => {
    const { map } = (await create()).data;
    const a = paintTiles(blankCustomMap(), [{ x: 1, y: 3 }], 'C'),
      b = paintTiles(blankCustomMap(), [{ x: 7, y: 3 }], 'A');
    const results = await Promise.all([
      call(alice, 'PUT', `/${map.id}`, { baseRevision: 1, map: body(a) }),
      call(alice, 'PUT', `/${map.id}`, { baseRevision: 1, map: body(b) }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const rows = db.sql.prepare('SELECT revision FROM tactics_custom_map_revisions WHERE map_id = ?').all(map.id);
    expect(rows).toHaveLength(2);
  });

  it('only the owner can read, edit, duplicate or delete', async () => {
    const { map } = (await create()).data;
    for (const [method, path, payload] of [
      ['GET', `/${map.id}`, undefined],
      ['PUT', `/${map.id}`, { baseRevision: 1, map: body() }],
      ['POST', `/${map.id}/duplicate`, undefined],
      ['DELETE', `/${map.id}`, undefined],
    ] as const)
      expect((await call(bob, method, path, payload)).status).toBe(404);
    expect((await call(bob, 'GET', '')).data.maps).toEqual([]);
    expect((await call(alice, 'GET', `/${map.id}`)).status).toBe(200);
  });

  it('duplicates as an independent map and deletes logically', async () => {
    const { map } = (await create()).data;
    const copy = (await call(alice, 'POST', `/${map.id}/duplicate`)).data.map;
    expect(copy.id).not.toBe(map.id);
    expect(copy.shareCode).not.toBe(map.shareCode);
    expect(copy.map.name).toBe('Nueva arena (copia)');
    expect((await call(alice, 'DELETE', `/${map.id}`)).status).toBe(200);
    expect((await call(alice, 'GET', `/${map.id}`)).status).toBe(404);
    expect((await call(alice, 'DELETE', `/${map.id}`)).status).toBe(404);
    // Revisions survive the delete (history / admitted matches).
    expect(db.sql.prepare('SELECT count(*) AS n FROM tactics_custom_map_revisions WHERE map_id = ?').get(map.id)).toEqual({ n: 1 });
    expect((await call(alice, 'GET', '')).data.maps.map((m: any) => m.id)).toEqual([copy.id]);
  });

  it('enforces the per-account map limit (deleted maps free a slot)', async () => {
    for (let i = 0; i < CUSTOM_MAP_LIMITS.maxMapsPerAccount; i++) expect((await create()).status).toBe(201);
    const over = await create();
    expect(over.status).toBe(409);
    expect(over.data.error.code).toBe('MAP_LIMIT');
    const first = (await call(alice, 'GET', '')).data.maps[0];
    await call(alice, 'DELETE', `/${first.id}`);
    clock += CUSTOM_MAP_LIMITS.writeWindowMs + 1;
    expect((await create()).status).toBe(201);
    expect((await create(bob)).status).toBe(201); // limits are per account
  });

  it('rate-limits bursts of writes', async () => {
    const { map } = (await create()).data;
    let base = 1;
    let limited = false;
    for (let i = 0; i < CUSTOM_MAP_LIMITS.maxWritesPerWindow + 2 && !limited; i++) {
      const r = await call(alice, 'PUT', `/${map.id}`, { baseRevision: base, map: body(paintTiles(blankCustomMap(), [{ x: i % 9, y: 3 }], i % 2 ? 'C' : 'A')) });
      if (r.status === 429) limited = true;
      else base = r.data.map.revision;
    }
    expect(limited).toBe(true);
    clock += CUSTOM_MAP_LIMITS.writeWindowMs + 1;
    expect((await call(alice, 'PUT', `/${map.id}`, { baseRevision: base, map: body(paintTiles(blankCustomMap(), [{ x: 0, y: 3 }], 'S')) })).status).toBe(200);
  });
});

describe('custom maps API: share codes', () => {
  it('codes are random, uppercase-insensitive, read-only and never expose the owner', async () => {
    const codes = new Set(Array.from({ length: 200 }, () => newShareCode()));
    expect(codes.size).toBe(200);
    const { map } = (await create()).data;
    const shared = await call(bob, 'GET', `/shared/${map.shareCode.toLowerCase()}`);
    expect(shared.status).toBe(200);
    expect(shared.data.shared).toMatchObject({ revision: 1, status: 'READY' });
    expect(Object.keys(shared.data.shared).sort()).toEqual(['code', 'map', 'revision', 'status', 'updatedAt']);
    expect(JSON.stringify(shared.data)).not.toMatch(/owner|alice|userId/);
    expect(JSON.stringify(shared.data)).not.toContain(map.id);
    expect((await call(bob, 'GET', '/shared/AAAAAAAAAA')).status).toBe(404);
    expect((await call(bob, 'GET', '/shared/../x')).status).toBe(404);
    // A code never grants edits.
    expect((await call(bob, 'PUT', `/${map.id}`, { baseRevision: 1, map: body() })).status).toBe(404);
  });

  it('drafts are not shareable; the code serves the latest READY revision', async () => {
    const draft = (await create(alice, body({ ...blankCustomMap(), spawns: { A: [], B: [] } }))).data.map;
    expect((await call(bob, 'GET', `/shared/${draft.shareCode}`)).status).toBe(404);
    const { map } = (await create()).data;
    await call(alice, 'PUT', `/${map.id}`, { baseRevision: 1, map: body({ ...blankCustomMap(), spawns: { A: [], B: [] } }) });
    const shared = await call(bob, 'GET', `/shared/${map.shareCode}`);
    expect(shared.data.shared.revision).toBe(1); // revision 2 is a draft
  });

  it('import creates an independent copy; deleting the original kills the code, not the copy', async () => {
    const { map } = (await create()).data;
    const imported = await call(bob, 'POST', '/import', { code: map.shareCode });
    expect(imported.status).toBe(201);
    const copy = imported.data.map;
    expect(copy.shareCode).not.toBe(map.shareCode);
    expect(copy.source).toEqual({ revision: 1 });
    await call(bob, 'PUT', `/${copy.id}`, { baseRevision: 1, map: body(paintTiles(blankCustomMap(), [{ x: 0, y: 3 }], 'A')) });
    const original = (await call(alice, 'GET', `/${map.id}`)).data.map;
    expect(original.revision).toBe(1);
    await call(alice, 'DELETE', `/${map.id}`);
    expect((await call(bob, 'GET', `/shared/${map.shareCode}`)).status).toBe(404);
    expect((await call(bob, 'POST', '/import', { code: map.shareCode })).status).toBe(404);
    expect((await call(bob, 'GET', `/${copy.id}`)).status).toBe(200);
  });
});

describe('custom maps: room resolution, freezing and exclusions', () => {
  it('resolves an exact READY revision for the owner or a code holder, frozen as custom:id@rev', async () => {
    const { map } = (await create()).data;
    const own = await resolvePlayableMap(db, alice.id, { mapId: map.id, revision: 1 });
    expect('ref' in own && own.ref).toBe(`custom:${map.id}@1`);
    const viaCode = await resolvePlayableMap(db, bob.id, { code: map.shareCode, revision: 1 });
    expect('ref' in viaCode).toBe(true);
    expect(await resolvePlayableMap(db, bob.id, { mapId: map.id, revision: 1 })).toEqual({ error: 'INVALID_MAP' });
    // Later edits create revision 2; revision 1 resolves to the same frozen definition.
    await call(alice, 'PUT', `/${map.id}`, { baseRevision: 1, map: body(paintTiles(blankCustomMap(), [{ x: 0, y: 3 }], '#')) });
    const again = await resolvePlayableMap(db, alice.id, { mapId: map.id, revision: 1 });
    expect('pvp' in again && again.pvp.layout[3]).toBe('.........');
    expect('pvp' in own && 'pvp' in again && JSON.stringify(own.pvp)).toBe('pvp' in again ? JSON.stringify(again.pvp) : '');
  });

  it('drafts, unknown revisions and deleted maps never resolve for new rooms', async () => {
    const draft = (await create(alice, body({ ...blankCustomMap(), spawns: { A: [], B: [] } }))).data.map;
    expect(await resolvePlayableMap(db, alice.id, { mapId: draft.id, revision: 1 })).toEqual({ error: 'INVALID_MAP' });
    const { map } = (await create()).data;
    expect(await resolvePlayableMap(db, alice.id, { mapId: map.id, revision: 7 })).toEqual({ error: 'INVALID_MAP' });
    await call(alice, 'DELETE', `/${map.id}`);
    expect(await resolvePlayableMap(db, alice.id, { mapId: map.id, revision: 1 })).toEqual({ error: 'INVALID_MAP' });
  });

  it('a tampered stored body is re-validated before any match', async () => {
    const { map } = (await create()).data;
    db.sql.prepare('UPDATE tactics_custom_map_revisions SET body = ? WHERE map_id = ?').run(JSON.stringify({ ...body(), extra: 1 }), map.id);
    expect(await resolvePlayableMap(db, alice.id, { mapId: map.id, revision: 1 })).toEqual({ error: 'INVALID_MAP' });
  });

  it('Ranked and official PvP map resolution reject custom references authoritatively', () => {
    // The Ranked queue and private official rooms only resolve maps through pvpMap().
    for (const id of ['custom:map_AAAAAAAAAAAAAAAA@1', 'map_AAAAAAAAAAAAAAAA'])
      for (const mode of ['DUEL', 'DOMINION'] as const) expect(() => pvpMap(id, mode)).toThrow('INVALID_MAP');
  });

  it('no custom map endpoint writes to economy, mastery, ranked or story tables', async () => {
    const tables = ['tactics_wallet_ledger', 'tactics_champion_mastery', 'tactics_ranked_players', 'tactics_profiles'];
    const count = () =>
      tables.map((t) => {
        try {
          return (db.sql.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
        } catch {
          return -1;
        }
      });
    const before = count();
    const { map } = (await create()).data;
    await call(alice, 'PUT', `/${map.id}`, { baseRevision: 1, map: body(paintTiles(blankCustomMap(), [{ x: 0, y: 3 }], 'A')) });
    await call(alice, 'POST', `/${map.id}/duplicate`);
    await call(bob, 'POST', '/import', { code: map.shareCode });
    await call(alice, 'DELETE', `/${map.id}`);
    expect(count()).toEqual(before);
  });
});
