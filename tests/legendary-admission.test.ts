import { verifiedSession } from "./support/d1";
import type { Room } from "../server/src/pvp";
import { createPlayer } from "../server/src/repo";
import { competitiveFixture } from "./support/competitive-profile";
import { protectionNamespace } from "./support/protection-hub";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_CONTENT } from "../src/game";
import { handle } from "../server/src/index";
import { PvPMatchRoom } from "../server/src/pvp";
import type { Env } from "../server/src/db";
import { addAccount, memoryD1 } from "./support/d1";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type DB = ReturnType<typeof memoryD1>;

class FakeSocket {
  closed = false;
  messages: string[] = [];
  constructor(
    public seat: number,
    public botProtocol = "ranked-bots-1",
  ) {}
  deserializeAttachment() {
    return {
      seat: this.seat,
      ...(this.botProtocol ? { botProtocol: this.botProtocol } : {}),
    };
  }
  serializeAttachment() {}
  send(s: string) {
    this.messages.push(s);
  }
  close() {
    this.closed = true;
  }
}

interface FakeRoom {
  data: Map<string, unknown>;
  sockets: FakeSocket[];
  make(): PvPMatchRoom;
  live: PvPMatchRoom;
}

let db: DB;
let env: Env;
let rooms: Map<string, FakeRoom>;
const deps = { content: DEFAULT_CONTENT, now: () => Date.now(), seed: () => 7 };

function namespace() {
  rooms = new Map();
  return {
    idFromName: (name: string) => name,
    get: (name: unknown) => {
      const key = String(name);
      if (!rooms.has(key)) {
        const data = new Map<string, unknown>(),
          sockets: FakeSocket[] = [];
        let init: Promise<unknown> = Promise.resolve();
        const ctx = {
          storage: {
            get: async <T>(k: string) =>
              structuredClone(data.get(k)) as T | undefined,
            put: async (k: string, v: unknown) =>
              void data.set(k, structuredClone(v)),
            setAlarm: async () => {},
            deleteAlarm: async () => {},
          },
          blockConcurrencyWhile: <T>(fn: () => Promise<T>) => {
            const p = fn();
            init = p;
            return p;
          },
          acceptWebSocket: () => {},
          getWebSockets: (tag?: string) =>
            sockets.filter(
              (s) => !s.closed && (tag === undefined || s.seat === Number(tag)),
            ),
        };
        const make = () =>
          new PvPMatchRoom(
            ctx as unknown as ConstructorParameters<typeof PvPMatchRoom>[0],
            env,
          );
        const entry: FakeRoom = { data, sockets, make, live: make() };
        rooms.set(key, entry);
        (entry as FakeRoom & { fetch(r: Request): Promise<Response> }).fetch =
          async (r: Request) => {
            await init;
            return entry.live.fetch(r);
          };
      }
      return rooms.get(key) as unknown as {
        fetch(r: Request): Promise<Response>;
      };
    },
  };
}

async function call(
  token: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Json }> {
  // Positive API cases model the current explicit-accept client; legacy cases override this marker.
  if (path === "/ranked/bot" && typeof body === "object" && body !== null)
    body = { acceptance: "MANUAL", ...body };
  const res = await handle(
    new Request(
      `https://api.test/api/tactics${path}${path.includes("?") ? "&" : "?"}botProtocol=ranked-bots-1&clientRelease=resonance-tower-1&legendaryProtocol=ranked-legendary-1`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    ),
    env,
    deps,
  );
  const result = (await res.json()) as Json;
  if (res.status !== 200)
    throw Error("HTTP " + res.status + " " + JSON.stringify(result));
  return { status: res.status, body: result };
}

async function player(name: string) {
  const account = addAccount(db, name);
  await createPlayer(
    db,
    account.id,
    name,
    competitiveFixture("mage").profile,
    [],
    { source: "STARTER", importedAt: null, now: Date.now() },
  );
  return { ...account, name };
}
type Player = Awaited<ReturnType<typeof player>>;

const queue = (p: Player, heroId = "mage", extra: Json = {}) =>
  call(p.token, "POST", "/ranked/queue", { heroId, ...extra });
const poll = (p: Player) => call(p.token, "GET", "/ranked/queue");
const count = (table: string) =>
  Number(db.sql.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000);
  db = memoryD1({ legacyProfiles: true });
  for (const f of [
    "0004_pvp.sql",
    "0005_pvp_dominion.sql",
    "0006_pvp_maps.sql",
    "0009_tactics_social.sql",
    "0010_pvp_room_started.sql",
    "0019_tactics_pvp_history.sql",
    "0030_tactics_ranked_bots.sql",
    "0046_tactics_ranked_legendary.sql",
  ])
    db.sql.exec(
      readFileSync(
        new URL(`../server/migrations/${f}`, import.meta.url),
        "utf8",
      ),
    );
  env = {
    DB: db,
    RANKED_LEGENDARY_ENABLED: "1",
    PVP_ROOMS: namespace(),
    RANKED_PRESEASON_ENABLED: "1",
    RANKED_BOTS_ENABLED: "1",
    SHAPESHIFTER_ENABLED: "1",
    SUMMONER_RITUALS_ENABLED: "1",
    FREE_CATALOG_ENABLED: "1",
  };
  env.SOCIAL_HUBS = protectionNamespace(env);
});
afterEach(() => vi.useRealTimers());

it("human priority never creates a legendary allocation when a compatible human waits", async () => {
  const a = await player("legend_human_a"),
    b = await player("legend_human_b");
  expect((await queue(a)).body.queue.state).toBe("SEARCHING");
  const r = await queue(b);
  expect(r.body.queue.state).toBe("MATCHED");
  expect(count("tactics_ranked_ai_allocations")).toBe(0);
});
it("new protocol assigns the persisted boss after IA deadline and keeps server reservation exclusive", async () => {
  const a = await player("legend_boss_a");
  db.sql
    .prepare("INSERT INTO tactics_ranked_ai_allocations VALUES(?,?,?,?,?)")
    .run(a.id, "stable", 1, "ogre_king", Date.now());
  await queue(a);
  vi.setSystemTime(Date.now() + 15000);
  const r = await poll(a);
  expect(r.body.queue.state).toBe("MATCHED");
  const entry = rooms.get(r.body.queue.code)!;
  const room = entry.data.get("room") as Json;
  expect(room.bot.identity.legendaryBoss).toBe("ogre_king");
  expect(room.members[1].loadout.cards).toEqual([]);
  expect(room.bot.policy.winRp).toBe(14);
  expect(count("tactics_match_reservations")).toBe(1);
  const repeat = await poll(a);
  expect(repeat.body.queue.code).toBe(r.body.queue.code);
  expect(count("tactics_match_reservations")).toBe(1);
});
it("old client gets normal IA despite a sticky legendary roll", async () => {
  const a = await player("legend_old");
  db.sql
    .prepare("INSERT INTO tactics_ranked_ai_allocations VALUES(?,?,?,?,?)")
    .run(a.id, "stable", 1, "abyss_phantom", Date.now());
  await queue(a);
  vi.setSystemTime(Date.now() + 15000);
  const response = await handle(
    new Request(
      "https://api.test/api/tactics/ranked/queue?clientRelease=resonance-tower-1",
      { headers: { Authorization: "Bearer " + a.token } },
    ),
    env,
    deps,
  );
  const r = (await response.json()) as Json;
  expect(r.queue.state).toBe("MATCHED");
  expect(
    (rooms.get(r.queue.code)!.data.get("room") as Json).bot.identity
      .legendaryBoss,
  ).toBeUndefined();
});
it("cancelling a boss lobby and searching again retains the original roll", async () => {
  const a = await player("legend_cancel");
  db.sql
    .prepare("INSERT INTO tactics_ranked_ai_allocations VALUES(?,?,?,?,?)")
    .run(a.id, "stable", 1, "abyss_phantom", Date.now());
  await queue(a);
  vi.setSystemTime(Date.now() + 15000);
  const r = await poll(a);
  expect(r.body.queue.state).toBe("MATCHED");
  await call(a.token, "POST", "/ranked/cancel", {});
  expect(count("tactics_ranked_ai_allocations")).toBe(1);
  expect(
    db.sql
      .prepare("SELECT selection_id FROM tactics_ranked_ai_allocations")
      .get()!.selection_id,
  ).toBe("stable");
});

it("real room readiness, boss alarm, two connected QA transports, privacy and restart preserve same-turn resolution", async () => {
  const a = await player("legend_ws");
  db.sql
    .prepare("INSERT INTO tactics_ranked_ai_allocations VALUES(?,?,?,?,?)")
    .run(a.id, "stable", 1, "abyss_phantom", Date.now());
  await queue(a);
  vi.setSystemTime(Date.now() + 15000);
  const matched = (await poll(a)).body.queue;
  const entry = rooms.get(matched.code)!;
  const internal = entry.live as unknown as { room: Room };
  internal.room.members[0]!.offlineAt = null;
  const ready = await entry.live.fetch(
    new Request("https://room/ready", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Pvp-User": String(a.id),
        "X-Pvp-Client-Release": "resonance-tower-1",
        "X-Pvp-Bot-Protocol": "ranked-bots-1",
        "X-Pvp-Legendary": "ranked-legendary-1",
        "X-Pvp-Readiness": "battle-readiness-1",
      },
      body: JSON.stringify({ loadout: internal.room.members[0]!.loadout }),
    }),
  );
  expect(ready.status).toBe(200);
  expect(internal.room.rulesRelease).toBe("ranked-legendary-1");
  const sid = verifiedSession(db, a.name);
  const transports = [0, 1].map(() => {
    const socket = new FakeSocket(0);
    socket.deserializeAttachment = () => ({
      seat: 0,
      botProtocol: "ranked-bots-1",
      legendaryProtocol: "ranked-legendary-1",
      clientRelease: "resonance-tower-1",
      sid,
      sessionCheckedAt: Date.now(),
    });
    return socket;
  });
  entry.sockets.push(...transports);
  const wire = (s: FakeSocket) =>
    s as unknown as Parameters<PvPMatchRoom["webSocketMessage"]>[0];
  await entry.live.webSocketMessage(
    wire(transports[0]!),
    JSON.stringify({
      type: "battle-ready",
      protocol: "battle-readiness-1",
      matchId: internal.room.matchId,
    }),
  );
  expect(internal.room.preparation!.phase).toBe("ACTIVE");
  // Local transport fixture brings the units within the authored spell range; no product override exists.
  internal.room.game!.units.find((u) => u.id === "champion-a")!.pos = {
    x: 2,
    y: 2,
  };
  internal.room.game!.units.find((u) => u.id === "champion-b")!.pos = {
    x: 5,
    y: 2,
  };
  if (internal.room.game!.duel!.active === 0)
    await entry.live.webSocketMessage(
      wire(transports[0]!),
      JSON.stringify({
        id: "pass",
        version: internal.room.version,
        command: { type: "END_TURN" },
      }),
    );
  vi.setSystemTime(Date.now() + 20000);
  await entry.live.alarm();
  expect(internal.room.game!.legendary!.announced).toBeUndefined();
  expect(internal.room.game!.legendary!.immediateAttacks).toBe(true);
  expect(internal.room.game!.units.find(u=>u.id==='champion-a')!.hp).toBeLessThan(internal.room.game!.units.find(u=>u.id==='champion-a')!.maxHp);
  const snapshots = transports.map((s) =>
    JSON.parse(
      s.messages.filter((x) => JSON.parse(x).type === "snapshot").at(-1)!,
    ),
  );
  expect(snapshots[0].game).toEqual(snapshots[1].game);
  expect(snapshots[0].game.rngState).toBe(0);
  expect(snapshots[0].game.duel).toBeUndefined();
  expect(snapshots[0].game.player.deck).toEqual([]);
  expect(snapshots[0].bot.identity.selectionId).toBeUndefined();
  const warning = structuredClone(internal.room.game!.legendary!.announced);
  entry.live = entry.make();
  await (
    env.PVP_ROOMS!.get(matched.code) as { fetch(r: Request): Promise<Response> }
  ).fetch(
    new Request("https://room/state", {
      method: "POST",
      body: "{}",
      headers: {
        "X-Pvp-User": String(a.id),
        "X-Pvp-Client-Release": "resonance-tower-1",
        "X-Pvp-Bot-Protocol": "ranked-bots-1",
        "X-Pvp-Legendary": "ranked-legendary-1",
        "X-Pvp-Readiness": "battle-readiness-1",
      },
    }),
  );
  expect((entry.data.get("room") as Room).game!.legendary!.announced).toEqual(
    warning,
  );
  const old = new FakeSocket(0);
  await entry.live.webSocketMessage(
    wire(old),
    JSON.stringify({ type: "ping" }),
  );
  expect(old.closed).toBe(true);
  expect(old.messages).toEqual([]);
});
