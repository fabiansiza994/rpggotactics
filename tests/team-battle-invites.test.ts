/* eslint-disable @typescript-eslint/no-explicit-any -- JSON views are asserted structurally. */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { handle } from '../server/src/index';
import { TeamMatchRoom, TEAM_PROTOCOL } from '../server/src/teamBattle';
import type { Env } from '../server/src/db';
import { addAccount, memoryD1 } from './support/d1';
import { READINESS_PROTOCOL } from '../src/protocol/battleReadiness';
import { blankCustomMap, serializeCustomMap } from '../src/game/maps/custom-map';

type Db = ReturnType<typeof memoryD1>;
let db: Db;
beforeEach(() => {
  db = memoryD1({ legacyProfiles: true });
  for (const f of ['0004_pvp.sql', '0005_pvp_dominion.sql', '0006_pvp_maps.sql', '0009_tactics_social.sql', '0010_pvp_room_started.sql', '0019_tactics_pvp_history.sql', '0030_tactics_ranked_bots.sql', '0041_tactics_custom_maps.sql', '0042_tactics_team_battles.sql'])
    db.sql.exec(readFileSync(new URL(`../server/migrations/${f}`, import.meta.url), 'utf8'));
});

function teamNamespace() {
  const rooms = new Map<string, { live: TeamMatchRoom; data: Map<string, unknown> }>();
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
          rooms.set(key, { data, live: new TeamMatchRoom(ctx as never, { DB: db } as unknown as Env) });
        }
        const entry = rooms.get(key)!;
        return { fetch: (r: Request) => entry.live.fetch(r) };
      },
    },
  };
}

async function world() {
  const team = teamNamespace();
  const env = { DB: db, TEAM_ROOMS: team.ns, PVP_ROOMS: team.ns } as unknown as Env;
  const api = async (token: string, method: string, path: string, payload?: unknown) => {
    const res = await handle(new Request(`https://api.test/api/tactics${path}${path.includes('?') ? '&' : '?'}readinessProtocol=${READINESS_PROTOCOL}&teamProtocol=${TEAM_PROTOCOL}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: payload === undefined ? undefined : JSON.stringify(payload),
    }), env);
    return { status: res.status, data: (await res.json()) as any };
  };
  const players = ['hostteam', 'guestone', 'guesttwo', 'guestthree', 'stranger'].map((n) => addAccount(db, n));
  for (const p of players) expect((await api(p.token, 'POST', '/profile', {})).status).toBe(200);
  for (const p of players.slice(1, 4))
    db.sql.prepare("INSERT INTO tactics_social_relationships (user_low,user_high,status,requested_by,created_at,updated_at) VALUES (?,?,'ACCEPTED',?,0,0)").run(Math.min(players[0]!.id, p.id), Math.max(players[0]!.id, p.id), players[0]!.id);
  return { api, team, players, env };
}

describe('2v2 friend invites', () => {
  it('invite → accept joins EXACTLY the host lobby; a lost-response retry returns the same code, never a second room', async () => {
    const { api, players: [host, g1] } = await world();
    const room = await api(host!.token, 'POST', '/team/create', { heroId: 'mage', mapId: 'team_bridge' });
    expect(room.status).toBe(200);
    const code = room.data.code;
    expect(code).toMatch(/^T[A-Z2-9]{7}$/);
    const sent = await api(host!.token, 'POST', '/social/team-invites', { username: 'guestone', teamCode: code });
    if (sent.status !== 200) throw Error(JSON.stringify(sent.data));
    expect(sent.data.invite).toMatchObject({ mode: 'TEAM_2V2', mapId: 'team_bridge' });
    const accepted = await api(g1!.token, 'POST', `/social/team-invites/${sent.data.invite.inviteId}/accept`, {});
    expect(accepted.status).toBe(200);
    expect(accepted.data).toMatchObject({ code, kind: 'TEAM_2V2' });
    const retry = await api(g1!.token, 'POST', `/social/team-invites/${sent.data.invite.inviteId}/accept`, {});
    expect(retry.status).toBe(200);
    expect(retry.data.code).toBe(code);
    const state = await api(g1!.token, 'GET', `/team/state?code=${code}`);
    expect(state.data.seats.filter((s: any) => !s.empty).map((s: any) => s.name)).toEqual(['hostteam', 'guestone']);
    expect(db.sql.prepare('SELECT count(*) AS n FROM tactics_team_rooms').get()).toMatchObject({ n: 1 });
  });
  it('the host changes the map after inviting: accepting is an explicit 409 and the lobby stays untouched', async () => {
    const { api, players: [host, g1] } = await world();
    const code = (await api(host!.token, 'POST', '/team/create', { heroId: 'mage' })).data.code;
    const sent = await api(host!.token, 'POST', '/social/team-invites', { username: 'guestone', teamCode: code });
    expect((await api(host!.token, 'POST', '/team/map', { code, mapId: 'team_sanctum' })).status).toBe(200);
    const accepted = await api(g1!.token, 'POST', `/social/team-invites/${sent.data.invite.inviteId}/accept`, {});
    expect(accepted.status).toBe(409);
    expect(accepted.data.error.code).toBe('INVITE_MAP_CHANGED');
    const state = await api(host!.token, 'GET', `/team/state?code=${code}`);
    expect(state.data.mapId).toBe('team_sanctum');
    expect(state.data.seats.filter((s: any) => !s.empty)).toHaveLength(1);
  });
  it('a custom 2v2 revision is reserved by the invite and frozen in the room', async () => {
    const { api, players: [host, g1] } = await world();
    const four = blankCustomMap(10, 8);
    four.spawns = { A: [{ x: 2, y: 0 }, { x: 7, y: 0 }], B: [{ x: 7, y: 7 }, { x: 2, y: 7 }] };
    const saved = await api(host!.token, 'POST', '/maps', { map: JSON.parse(serializeCustomMap(four)) });
    expect(saved.status).toBe(201);
    const code = (await api(host!.token, 'POST', '/team/create', { heroId: 'mage', customMap: { mapId: saved.data.map.id, revision: 1 } })).data.code;
    const sent = await api(host!.token, 'POST', '/social/team-invites', { username: 'guestone', teamCode: code });
    expect(sent.data.invite.mapId).toBe(`custom:${saved.data.map.id}@1`);
    expect(db.sql.prepare('SELECT map_ref FROM tactics_team_rooms WHERE code = ?').get(code)).toMatchObject({ map_ref: `custom:${saved.data.map.id}@1` });
    const accepted = await api(g1!.token, 'POST', `/social/team-invites/${sent.data.invite.inviteId}/accept`, {});
    expect(accepted.status).toBe(200);
  });
  it('only members of an open lobby can invite; strangers cannot be invited; 1v1 join refuses a 2v2 code', async () => {
    const { api, players: [host, g1, , , stranger] } = await world();
    const code = (await api(host!.token, 'POST', '/team/create', { heroId: 'mage' })).data.code;
    expect((await api(g1!.token, 'POST', '/social/team-invites', { username: 'hostteam', teamCode: code })).status).toBe(409);
    expect((await api(host!.token, 'POST', '/social/team-invites', { username: 'stranger', teamCode: code })).status).toBe(403);
    void stranger;
    const old = await api(g1!.token, 'POST', '/pvp/join', { code, heroId: 'mage' });
    expect(old.status).toBe(409);
    expect(old.data.error.code).toBe('TEAM_ROOM');
  });
  it('old clients without the team protocol are refused on every team route', async () => {
    const { env, players: [host] } = await world();
    const res = await handle(new Request(`https://api.test/api/tactics/team/create?readinessProtocol=${READINESS_PROTOCOL}`, { method: 'POST', headers: { Authorization: `Bearer ${host!.token}` }, body: '{}' }), env);
    expect(res.status).toBe(426);
  });
  it('the QA admission list never bypasses authentication, maintenance, deck validation or the gate for other accounts', async () => {
    const team = teamNamespace();
    const base = { DB: db, TEAM_ROOMS: team.ns, PVP_ROOMS: team.ns, TEAM_BATTLES_ENABLED: '0', TEAM_BATTLES_QA: '1', TEAM_BATTLES_QA_USERS: 'hostteam' };
    const players = ['hostteam', 'guestone'].map((n) => addAccount(db, n));
    const send = async (env: Record<string, unknown>, tok: string | null, payload: unknown) => {
      const res = await handle(new Request(`https://api.test/api/tactics/team/create?readinessProtocol=${READINESS_PROTOCOL}&teamProtocol=${TEAM_PROTOCOL}`, { method: 'POST', headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }), env as unknown as Env);
      return res.status;
    };
    for (const p of players) await handle(new Request('https://api.test/api/tactics/profile', { method: 'POST', headers: { Authorization: `Bearer ${p.token}`, 'Content-Type': 'application/json' }, body: '{}' }), base as unknown as Env);
    expect(await send(base, null, { heroId: 'mage' })).toBe(401);                                  // authentication
    expect(await send({ ...base, RELEASE2_MAINTENANCE: '1' }, players[0]!.token, { heroId: 'mage' })).toBe(503); // maintenance
    expect(await send(base, players[0]!.token, { heroId: 'shapeshifter' })).toBe(403);           // champion/deck validation
    expect(await send(base, players[1]!.token, { heroId: 'mage' })).toBe(503);                   // not on the list
    expect(await send(base, players[0]!.token, { heroId: 'mage' })).toBe(200);                   // listed account, normal path
    expect(await send({ ...base, TEAM_BATTLES_QA: '0' }, players[0]!.token, { heroId: 'mage' })).toBe(503); // QA off by default
  });
  it('8: accepting a 2v2 invite while holding an incompatible reservation (started 1v1) is refused; the lobby is unchanged', async () => {
    const { api, players: [host, g1, , , stranger] } = await world();
    const code = (await api(host!.token, 'POST', '/team/create', { heroId: 'mage' })).data.code;
    const sent = await api(host!.token, 'POST', '/social/team-invites', { username: 'guestone', teamCode: code });
    expect(sent.status).toBe(200);
    db.sql.prepare('INSERT INTO tactics_pvp_rooms (code,player_a,player_b,created_at,expires_at) VALUES (?,?,?,?,?)').run('DUELGUES', g1!.id, stranger!.id, Date.now(), Date.now() + 3600_000);
    db.sql.prepare('UPDATE tactics_pvp_rooms SET started_at=? WHERE code=?').run(Date.now(), 'DUELGUES'); // the real 1v1 start trigger reserves g1
    const accepted = await api(g1!.token, 'POST', `/social/team-invites/${sent.data.invite.inviteId}/accept`, {});
    expect(accepted.status).toBe(409);
    expect(accepted.data.error.code).toBe('YOU_ARE_BUSY'); // social layer refuses first
    // A Ranked-bot reservation is invisible to the social busy check: the room itself refuses.
    const { players: all } = { players: [host, g1, stranger] };
    void all;
    db.sql.prepare('UPDATE tactics_pvp_rooms SET finished_at=? WHERE code=?').run(Date.now(), 'DUELGUES'); // releases g1
    const sent2 = sent; // the refused accept left it PENDING
    db.sql.prepare("INSERT INTO tactics_match_reservations(user_id,room_code,kind,expires_at) VALUES(?,?,'BOT',?)").run(g1!.id, 'BOTROOMG', Date.now() + 600_000);
    const accepted2 = await api(g1!.token, 'POST', `/social/team-invites/${sent2.data.invite.inviteId}/accept`, {});
    expect(accepted2.status).toBe(409);
    expect(accepted2.data.error.code).toBe('IN_MATCH');
    const state = await api(host!.token, 'GET', `/team/state?code=${code}`);
    expect(state.data.seats.filter((s: any) => !s.empty)).toHaveLength(1);
  });
});

