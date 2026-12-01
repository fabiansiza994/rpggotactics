import { it, expect, describe } from "vitest";
import { makeEngine, mutable, setHand, unit, p, ctxFor } from "./helpers";
import { applyStatus } from "../src/game/domain/statuses/status-rules";
import { createBoxStock, drawBox, boxTotal } from "../src/game/store/boxes";
import { DEFAULT_CONTENT } from "../src/game/data";
import { THUNDER_CARD_IDS } from "../src/game/store/market-expansions";
import { copyLimit } from "../src/game/collection/deck-rules";
import { DECK_RULES } from "../src/game/data/rules";
import { resonanceAnchors } from "../src/game/domain/combat/resonance";
import { applyDuel, createDuel, duelView } from "../src/game/pvp/duel";
import {
  CONTENT_RELEASE,
  supportsRoomRelease,
} from "../src/game/pvp/content-release";
function setup() {
  const e = makeEngine({
    hero: { heroId: "mage", pos: p(1, 2) },
    enemies: [{ id: "orc", enemyId: "orc_warrior", pos: p(3, 2) }],
  });
  for (const u of mutable(e).units) {
    u.hp = u.maxHp = 100;
    u.armor = u.shield = 0;
  }
  return e;
}
function build(e: ReturnType<typeof setup>, uid?: string) {
  const [c] = setHand(e, ["resonance_tower"]);
  uid ??= `tower-${e.state.round}-${mutable(e).nextId++}`;
  mutable(e).player.hand[0]!.uid = uid;
  return e.dispatch({ type: "PLAY_CARD", cardUid: uid ?? c!, target: null });
}
function four(e: ReturnType<typeof setup>) {
  for (let i = 0; i < 4; i++) {
    mutable(e).round = i + 1;
    mutable(e).player.energy = 1;
    mutable(e).player.movePoints = 2;
    expect(build(e).ok).toBe(true);
  }
}
describe("Resonance authority and invariants", () => {
  it("builds one through four on separate turns, consumes both resources and automatically activates", () => {
    const e = setup(),
      before = JSON.stringify(e.state.board);
    for (let i = 0; i < 4; i++) {
      mutable(e).round = i + 1;
      mutable(e).player.energy = i;
      mutable(e).player.movePoints = 3;
      const r = build(e);
      expect(r.ok).toBe(true);
      const n = e.state.resonanceNetworks![e.heroId]!;
      expect(n.towers).toHaveLength(i + 1);
      expect(n.active).toBe(i === 3);
      expect(n.bonus).toBe(i === 3 ? 2 : 0);
      expect(e.state.player.energy).toBe(0);
      expect(e.state.player.movePoints).toBe(0);
    }
    expect(JSON.stringify(e.state.board)).toBe(before);
    expect(e.state.units).toHaveLength(2);
  });
  it("rejects no resources, second construction, reused recovered UID, fifth and old rules", () => {
    const e = setup();
    mutable(e).player.energy = mutable(e).player.movePoints = 0;
    expect(build(e).ok).toBe(false);
    mutable(e).player.energy = 1;
    expect(build(e, "original").ok).toBe(true);
    mutable(e).player.energy = 4;
    expect(build(e).ok).toBe(false);
    mutable(e).round++;
    expect(build(e, "original").ok).toBe(false);
    const full = setup();
    four(full);
    mutable(full).round = 10;
    mutable(full).player.energy = 2;
    expect(build(full).ok).toBe(false);
    const old = setup();
    delete mutable(old).resonanceRules;
    expect(build(old).ok).toBe(false);
  });
  it("does not bypass incapacity or consume on rejection", () => {
    const e = setup();
    applyStatus(ctxFor(e), unit(e, e.heroId), "STUNNED", 1, e.heroId);
    const before = e.state.player.energy;
    expect(build(e).ok).toBe(false);
    expect(e.state.player.energy).toBe(before);
  });
  it("persists through snapshot but starts empty in new battle", () => {
    const e = setup();
    four(e);
    const saved = JSON.parse(JSON.stringify(e.state));
    expect(saved.resonanceNetworks[e.heroId].active).toBe(true);
    unit(e, e.heroId).statuses = [];
    expect(e.state.resonanceNetworks![e.heroId]!.active).toBe(true);
    expect(setup().state.resonanceNetworks).toBeUndefined();
  });
  it("adds2 only to Thunder attacks, after Power5 including Incarnation, not with three towers", () => {
    for (const card of ["thunder_discharge", "fireball"]) {
      const a = setup(),
        b = setup();
      four(b);
      for (const e of [a, b]) {
        mutable(e).player.energy = 50;
        applyStatus(
          ctxFor(e),
          unit(e, e.heroId),
          "THUNDER_INCARNATION",
          3,
          e.heroId,
        );
        applyStatus(ctxFor(e), unit(e, e.heroId), "OVERCHARGED", 3, e.heroId);
        applyStatus(ctxFor(e), unit(e, e.heroId), "STORM_AVATAR", 3, e.heroId);
        const [uid] = setHand(e, [card]);
        expect(
          e.dispatch({ type: "PLAY_CARD", cardUid: uid!, target: p(3, 2) }).ok,
        ).toBe(true);
      }
      expect(unit(a, "orc").hp - unit(b, "orc").hp).toBe(
        card === "thunder_discharge" ? 2 : 0,
      );
    }
  });
  it("keeps external anchors for small and large maps", () => {
    for (const [w, h] of [
      [4, 4],
      [9, 7],
      [18, 12],
    ]) {
      const a = resonanceAnchors(w!, h!);
      expect(a).toHaveLength(4);
      expect(
        a.every(
          (p) => p.x < 0 || p.x >= w! - 0.5 || p.y < 0 || p.y >= h! - 0.5,
        ),
      ).toBe(true);
    }
  });
});
it("new Thunder boxes contain exactly one tower in80; other products unchanged", () => {
  const pool = THUNDER_CARD_IDS.map((id) => DEFAULT_CONTENT.cards[id]!);
  const stock = createBoxStock(pool);
  expect(stock.resonance_tower).toBe(1);
  expect(boxTotal(stock)).toBe(80);
  const full = drawBox(stock, 80, () => 0);
  expect(full.slots.filter((id) => id === "resonance_tower")).toHaveLength(1);
  expect(boxTotal(full.remaining)).toBe(0);
  expect(copyLimit(DEFAULT_CONTENT.cards.resonance_tower!, DECK_RULES)).toBe(4);
});
it("client gate preserves old room compatibility and two public projections", () => {
  expect(supportsRoomRelease("thunder-incarnation-2", CONTENT_RELEASE)).toBe(
    false,
  );
  expect(supportsRoomRelease(CONTENT_RELEASE, "thunder-incarnation-2")).toBe(
    true,
  );
  const l = { heroId: "mage", cards: [{ cardId: "fireball", count: 40 }] };
  let s = createDuel([l, l], 1, "DUEL", "classic", DEFAULT_CONTENT);
  s.player.energy = 1;
  s.player.hand = [{ uid: "tower-public", cardId: "resonance_tower" }];
  s = applyDuel(
    s,
    { type: "PLAY_CARD", cardUid: "tower-public", target: null },
    DEFAULT_CONTENT,
  ).state;
  for (const seat of [0, 1] as const) {
    const v = duelView(s, seat, DEFAULT_CONTENT);
    expect(v.resonanceNetworks).toEqual(s.resonanceNetworks);
    expect(v.rngState).toBe(0);
    expect(v.player.deck).toEqual([]);
  }
});
it("authoritative purchase persists exactly one Tower per complete80-card box; receipt replay grants nothing", async () => {
  const { marketFixture } = await import("./support/marketReorg");
  const f = await marketFixture();
  try {
    const catalog = await f.catalog(),
      offer = catalog.offers.find(
        (o: { id: string }) => o.id === "booster_thunder_god_x10",
      );
    expect(offer).toBeTruthy();
    const initial =
      (await f.call("GET", "/state")).data.profile.heroes.mage.collection
        .resonance_tower?.copies ?? 0;
    const first = await f.buy(offer.id, "resonance-a");
    expect(first.status).toBe(200);
    const second = await f.buy(offer.id, "resonance-b");
    expect(second.status).toBe(200);
    const after =
      (await f.call("GET", "/state")).data.profile.heroes.mage.collection
        .resonance_tower?.copies ?? 0;
    expect(after - initial).toBe(1);
    const replay = await f.call("POST", "/store/purchase", {
      offerId: offer.id,
      idempotencyKey: "resonance-b",
      receiptOnly: true,
    });
    expect(replay.status).toBe(200);
    expect(replay.data.replayed).toBe(true);
    expect(
      (await f.call("GET", "/state")).data.profile.heroes.mage.collection
        .resonance_tower?.copies ?? 0,
    ).toBe(after);
    const remaining = (await f.catalog()).offers.find(
      (o: { id: string }) => o.id === offer.id,
    ).booster.box.remaining;
    expect(boxTotal(remaining)).toBe(0);
  } finally {
    f.db.sql.close();
  }
});
it("several electrical hits on one recipient get exactly one network bonus", async () => {
  const { applyEffects } = await import("../src/game/domain/cards/effects");
  const { resolveTarget } = await import("../src/game/domain/cards/targeting");
  for (const count of [1, 3]) {
    const a = setup(),
      b = setup();
    four(b);
    for (const e of [a, b]) {
      const ctx = ctxFor(e),
        hero = unit(e, e.heroId),
        card = e.content.cards.thunder_discharge!,
        resolved = resolveTarget(
          ctx,
          hero,
          card.targeting,
          p(3, 2),
          undefined,
          undefined,
        )!;
      applyEffects(
        { ctx, caster: hero, resolved, cardId: card.id, cardUid: "multi" },
        Array.from({ length: count }, () => ({
          type: "DAMAGE" as const,
          amount: 2,
          damageType: "ARCANE" as const,
          to: "ENEMIES" as const,
          electrical: true,
        })),
      );
    }
    expect(unit(a, "orc").hp - unit(b, "orc").hp).toBe(2);
  }
});
it("no bonus at3 towers; passive proximity remains1 with an active network", async () => {
  const { pulseThunderIncarnation } =
    await import("../src/game/domain/combat/thunder-incarnation");
  const e = setup();
  four(e);
  applyStatus(ctxFor(e), unit(e, e.heroId), "THUNDER_INCARNATION", 3, e.heroId);
  const events: import("../src/game").GameEvent[] = [];
  pulseThunderIncarnation(ctxFor(e, events), "PLAYER");
  expect(
    events
      .filter((x) => x.type === "UNIT_DAMAGED")
      .map((x) => (x.type === "UNIT_DAMAGED" ? x.rawAmount : 0)),
  ).toEqual([1]);
  const n = mutable(e).resonanceNetworks![e.heroId]!;
  n.active = false;
  n.towers.pop();
  const { resonanceBonus } =
    await import("../src/game/domain/combat/resonance");
  expect(resonanceBonus(e.state, e.heroId)).toBe(0);
});
it("0045 follows0043 and0044 locally; frozen Incarnation Story has no network marker", async () => {
  const { memoryD1 } = await import("./support/d1");
  const { readFileSync } = await import("node:fs");
  const db = memoryD1({ storyTransition: true, storyVersioning: true });
  try {
    for (const file of [
      "0043_tactics_arcane_power_rules.sql",
      "0044_tactics_thunder_incarnation_rules.sql",
      "0045_tactics_resonance_rules.sql",
    ])
      db.sql.exec(readFileSync("server/migrations/" + file, "utf8"));
    expect(
      db.sql
        .prepare(
          "SELECT engine,phase FROM tactics_story_rule_transition WHERE id=1",
        )
        .get(),
    ).toMatchObject({ engine: "resonance-tower-1", phase: "ACTIVE" });
    expect(
      db.sql
        .prepare(
          "SELECT engine FROM tactics_story_rule_versions WHERE engine=?",
        )
        .get("thunder-incarnation-2"),
    ).toBeTruthy();
  } finally {
    db.sql.close();
  }
  const { storyBattle, STORY_CONTENT, STORY_RULES_CURRENT } =
    await import("../src/game/run/story-rules");
  const { createProfile, createRun, ASCENT_CAMPAIGN } =
    await import("../src/game");
  const profile = createProfile(STORY_CONTENT),
    run = createRun(ASCENT_CAMPAIGN, STORY_CONTENT, 77, "mage");
  expect(
    storyBattle("thunder-incarnation-2", profile, run, 77).state.resonanceRules,
  ).toBeUndefined();
  expect(
    storyBattle(STORY_RULES_CURRENT, profile, run, 77).state.resonanceRules,
  ).toBe(1);
});
it("existing partially opened Thunder boxes keep their stock; only an explicit reset adopts the guarantee", async () => {
  const { marketFixture } = await import("./support/marketReorg");
  const f = await marketFixture();
  try {
    const old = createBoxStock(
      THUNDER_CARD_IDS.filter((id) => id !== "resonance_tower").map(
        (id) => DEFAULT_CONTENT.cards[id]!,
      ),
    );
    const remaining = { ...old };
    const donor = Object.keys(remaining).find((id) => remaining[id]! >= 4)!;
    remaining[donor]! -= 4;
    f.db.sql
      .prepare(
        "INSERT INTO tactics_expansion_boxes(user_id,expansion_id,generation,version,revision,initial_json,remaining_json,updated_at) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        f.account.id,
        "thunder_god",
        2,
        3,
        "thunder-god-v2",
        JSON.stringify(old),
        JSON.stringify(remaining),
        0,
      );
    const c = await f.catalog(),
      offer = c.offers.find(
        (o: { id: string }) => o.id === "booster_thunder_god_x1",
      );
    expect(offer.booster.box.remaining).toEqual(remaining);
    expect(offer.booster.revision).toBe("thunder-god-v2");
    expect(offer.booster.box.initial.resonance_tower).toBeUndefined();
    const request = {
      expansionId: "thunder_god",
      idempotencyKey: "resonance-reset",
      generation: 2,
      version: 3,
    };
    for (const response of await Promise.all([
      f.call("POST", "/store/box/reset", request),
      f.call("POST", "/store/box/reset", request),
    ]))
      expect(response.status).toBe(200);
    const after = await f.catalog(),
      updated = after.offers.find((o: { id: string }) => o.id === offer.id);
    expect(updated.booster.box.generation).toBe(3);
    expect(updated.booster.box.initial.resonance_tower).toBe(1);
    expect(boxTotal(updated.booster.box.initial)).toBe(80);
    expect(after.wallet).toEqual(c.wallet);
  } finally {
    f.db.sql.close();
  }
});
it("network bonus applies once to each affected enemy, with ordinary armor and shields", async () => {
  const { applyEffects } = await import("../src/game/domain/cards/effects");
  const { resolveTarget } = await import("../src/game/domain/cards/targeting");
  const a = setup(),
    b = setup();
  four(b);
  for (const e of [a, b]) {
    const original = unit(e, "orc");
    original.armor = 1;
    original.shield = 1;
    mutable(e).units.push({
      ...structuredClone(original),
      id: "second",
      pos: p(3, 3),
    });
    const ctx = ctxFor(e),
      hero = unit(e, e.heroId),
      card = e.content.cards.thunder_discharge!,
      base = resolveTarget(
        ctx,
        hero,
        card.targeting,
        p(3, 2),
        undefined,
        undefined,
      )!;
    const resolved = { ...base, affectedTiles: [p(3, 2), p(3, 3)] };
    applyEffects(
      { ctx, caster: hero, resolved, cardId: card.id, cardUid: "area" },
      [
        {
          type: "DAMAGE",
          amount: 3,
          damageType: "ARCANE",
          to: "ENEMIES",
          electrical: true,
        },
      ],
    );
  }
  for (const id of ["orc", "second"])
    expect(unit(a, id).hp - unit(b, id).hp).toBe(2);
});
it("Deck Builder accepts four owned copies but rejects five through shared authoritative validation", async () => {
  const { validateDeck } = await import("../src/game/collection/deck-rules");
  for (const count of [4, 5]) {
    const errors = validateDeck(
      [{ cardId: "resonance_tower", count }],
      "mage",
      () => 10,
      DEFAULT_CONTENT,
      DECK_RULES,
    );
    expect(errors.some((e) => e.code === "COPY_LIMIT")).toBe(count === 5);
  }
});
