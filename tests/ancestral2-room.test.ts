import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { PvPMatchRoom, PVP_CONTENT, type Room } from "../server/src/pvp";
import { createDuel } from "../src/game/pvp/duel";
import { CONTENT_RELEASE } from "../src/game/pvp/content-release";
import type { Command } from "../src/game";
import { memoryD1 } from "./support/d1";
async function harness() {
  const db = memoryD1(),
    load = { heroId: "summoner", cards: PVP_CONTENT.heroes.summoner!.deck },
    game = createDuel([load, load], 42, "DUEL", "classic", PVP_CONTENT);
  game.player.hand = [
    { uid: "pact", cardId: "anubis_pact" },
    { uid: "secret", cardId: "judgment_blessing" },
  ];
  game.player.deck = [
    { uid: "material", cardId: "ritual_essence" },
    { uid: "another", cardId: "rune_stone" },
  ];
  game.player.energy = 10;
  game.units.find((u) => u.id === game.player.heroId)!.hp = 10;
  const now = Date.now(),
    data = new Map<string, unknown>();
  data.set("room", {
    code: "ANCESTRAL2",
    matchId: "ancestral2-local",
    firstPlayer: game.duel!.active,
    createdAt: now,
    startedAt: now,
    expiresAt: now + 3600000,
    version: 1,
    members: [0, 1].map((_, i) => ({
      id: i + 1,
      name: "QA" + i,
      loadout: load,
      ready: true,
      offlineAt: null,
      clientRelease: CONTENT_RELEASE,
    })),
    game,
    deadline: now + 90000,
    result: null,
    commandCount: 0,
    ticket: {},
    rematch: [],
    contentRelease: CONTENT_RELEASE,
    rulesRelease: CONTENT_RELEASE,
  } satisfies Room);
  let ready = Promise.resolve();
  const ctx = {
    storage: {
      get: async (k: string) => structuredClone(data.get(k)),
      put: async (k: string, v: unknown) => {
        data.set(k, structuredClone(v));
      },
      setAlarm: async () => {},
      deleteAlarm: async () => {},
    },
    blockConcurrencyWhile: (fn: () => Promise<void>) => {
      ready = fn();
      return ready;
    },
    getWebSockets: () => [],
    acceptWebSocket: () => {},
  };
  const restore = async () => {
    const live = new PvPMatchRoom(
      ctx as unknown as ConstructorParameters<typeof PvPMatchRoom>[0],
      { DB: db },
    );
    await ready;
    return live;
  };
  type Driver = {
    serial<T>(fn: () => Promise<T>): Promise<T>;
    applyRoomCommand(
      seat: number,
      a: { id: string; version: number; command: Command },
    ): Promise<boolean>;
  };
  const snapshot = () => data.get("room") as Room;
  return {
    db,
    data,
    snapshot,
    restore,
    command: (
      live: PvPMatchRoom,
      id: string,
      command: Command,
      version = snapshot().version,
    ) => {
      const d = live as unknown as Driver;
      return d.serial(() =>
        d.applyRoomCommand(snapshot().game!.duel!.active, {
          id,
          version,
          command,
        }),
      );
    },
  };
}
it("Anubis PAY and TAKE survive DO restoration; concurrent network retries heal/search only once", async () => {
  const h = await harness();
  try {
    let live = await h.restore();
    await h.command(live, "cast", {
      type: "PLAY_CARD",
      cardUid: "pact",
      target: null,
    });
    expect(h.snapshot().game!.player.pendingCardChoice?.ancestralStage).toBe(
      "PACT_PAY",
    );
    live = await h.restore();
    await h.command(live, "pay", {
      type: "RESOLVE_CARD_CHOICE",
      choiceUid: "PAY",
    });
    expect(h.snapshot().game!.player.pendingCardChoice?.ancestralStage).toBe(
      "PACT_TAKE",
    );
    live = await h.restore();
    const version = h.snapshot().version;
    await Promise.all([
      h.command(
        live,
        "take",
        { type: "RESOLVE_CARD_CHOICE", choiceUid: "material" },
        version,
      ),
      h.command(
        live,
        "take",
        { type: "RESOLVE_CARD_CHOICE", choiceUid: "material" },
        version,
      ),
    ]);
    const s = h.snapshot().game!;
    expect(s.units.find((u) => u.id === s.player.heroId)!.hp).toBe(11);
    expect(s.player.energy).toBe(8);
    expect(s.player.hand.filter((c) => c.uid === "material")).toHaveLength(1);
    expect(s.player.pendingCardChoice).toBeUndefined();
    expect(s.player.anubisPact?.lastPaidTurn).toBe(s.player.ancestralOwnTurns);
  } finally {
    h.db.sql.close();
  }
});
it("Anubis unanswered payment expires by declining, never silently heals or searches", async () => {
  const h = await harness();
  try {
    let live = await h.restore();
    await h.command(live, "cast", {
      type: "PLAY_CARD",
      cardUid: "pact",
      target: null,
    });
    const r = h.snapshot();
    r.deadline = Date.now() - 1;
    h.data.set("room", r);
    live = await h.restore();
    await live.alarm();
    const s = h.snapshot().game!,
      banks = [s.player, s.duel!.other],
      p = banks.find((p) => p.discard.some((c) => c.uid === "pact"))!;
    expect(p).toBeTruthy();
    expect(p.anubisPact).toBeUndefined();
    expect(banks.flatMap((p) => p.hand).some((c) => c.uid === "material")).toBe(
      false,
    );
  } finally {
    h.db.sql.close();
  }
});
it("migration0048 registers new verification rules without removing0043–0047 or changing gameplay data", () => {
  const db = memoryD1();
  try {
    for (const f of [
      "0043_tactics_arcane_power_rules.sql",
      "0044_tactics_thunder_incarnation_rules.sql",
      "0045_tactics_resonance_rules.sql",
      "0046_tactics_ranked_legendary.sql",
      "0047_tactics_ancestral_support_rules.sql",
    ])
      db.sql.exec(
        readFileSync(
          new URL("../server/migrations/" + f, import.meta.url),
          "utf8",
        ),
      );
    const before = db.sql
      .prepare("SELECT engine FROM tactics_story_rule_versions ORDER BY engine")
      .all();
    db.sql.exec(
      readFileSync(
        new URL(
          "../server/migrations/0048_tactics_ancestral_secrets_2_rules.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(
      db.sql
        .prepare(
          "SELECT engine FROM tactics_story_rule_versions ORDER BY engine",
        )
        .all(),
    ).toEqual(expect.arrayContaining(before));
    expect(
      db.sql
        .prepare(
          "SELECT engine,phase FROM tactics_story_rule_transition WHERE id=1",
        )
        .get(),
    ).toEqual({ engine: "ancestral-secrets-2", phase: "ACTIVE" });
  } finally {
    db.sql.close();
  }
});
