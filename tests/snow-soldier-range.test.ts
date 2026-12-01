import { describe, it, expect } from "vitest";
import { makeEngine, mutable, unit, ctxFor, p } from "./helpers";
import { GameEngine, DEFAULT_CONTENT } from "../src/game";
import {
  spawnSummon,
  actSummons,
  preyStrike,
} from "../src/game/domain/summons/summons";
import { summonAttackRange } from "../src/game/domain/summons/attack-range";
import {
  applyStatus,
  expireTurnStartStatuses,
} from "../src/game/domain/statuses/status-rules";
import { createDuel, duelView } from "../src/game/pvp/duel";
function setup(active = true, distance = 2, wall = false) {
  const e = makeEngine({
    hero: { heroId: "mage", pos: p(0, 0) },
    ...(wall
      ? { layout: [".......", ".......", "..#....", ".......", "......."] }
      : {}),
    enemies: [{ id: "enemy", enemyId: "orc_warrior", pos: p(1 + distance, 2) }],
  });
  const h = unit(e, e.heroId);
  if (active) applyStatus(ctxFor(e), h, "ABSOLUTE_ZERO", 1, h.id);
  const soldier = spawnSummon(ctxFor(e), h, "snow_soldier", p(1, 2))!;
  soldier.summon!.readyRound = 0;
  soldier.moveRange = 0;
  const target = unit(e, "enemy");
  target.armor = target.shield = 0;
  return { e, h, soldier, target };
}
function fire(e: GameEngine, id: string) {
  const events: unknown[] = [];
  actSummons(
    { ...ctxFor(e), emit: (event) => events.push(event) },
    undefined,
    id,
  );
  return events;
}
describe("Snow Soldier live climate range", () => {
  it.each([false, true])("adjacent remains legal, climate=%s", (active) => {
    const { e, soldier, target } = setup(active, 1);
    const hp = target.hp;
    fire(e, soldier.id);
    expect(target.hp).toBe(hp - 2);
  });
  it("range two attacks in place with existing ice projectile, including AI movement budget", () => {
    const { e, soldier, target } = setup();
    soldier.moveRange = 2;
    const hp = target.hp;
    const events = fire(e, soldier.id);
    expect(soldier.pos).toEqual(p(1, 2));
    expect(target.hp).toBe(hp - 2);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "SNOWBALL_FIRED",
        from: p(1, 2),
        to: p(3, 2),
      }),
    );
  });
  it.each([
    [false, 2],
    [true, 3],
  ] as const)(
    "rejects out of range climate=%s distance=%s",
    (active, distance) => {
      const { e, soldier, target } = setup(active, distance);
      const hp = target.hp;
      expect(fire(e, soldier.id)).not.toContainEqual(
        expect.objectContaining({ type: "SUMMON_ATTACKED" }),
      );
      expect(target.hp).toBe(hp);
    },
  );
  it("expiry immediately restores melee, no cached bonus", () => {
    const { e, h, soldier, target } = setup();
    expect(
      summonAttackRange(
        e.state,
        soldier,
        DEFAULT_CONTENT.summons!.snow_soldier!,
      ),
    ).toBe(2);
    expireTurnStartStatuses(ctxFor(e), h);
    expect(
      summonAttackRange(
        e.state,
        soldier,
        DEFAULT_CONTENT.summons!.snow_soldier!,
      ),
    ).toBe(1);
    const hp = target.hp;
    fire(e, soldier.id);
    expect(target.hp).toBe(hp);
  });
  it("blocks line of sight through an obstacle", () => {
    const { e, soldier, target } = setup(true, 2, true);
    const hp = target.hp;
    fire(e, soldier.id);
    expect(target.hp).toBe(hp);
  });
  it("uses Manhattan geometry and keeps marked-prey target planning in place", () => {
    const { e, soldier, target } = setup();
    target.pos = p(2, 3);
    const def = {
      ...DEFAULT_CONTENT.summons!.snow_soldier!,
      attackRange: summonAttackRange(
        e.state,
        soldier,
        DEFAULT_CONTENT.summons!.snow_soldier!,
      ),
    };
    expect(preyStrike(ctxFor(e), soldier, def, target, false)?.path).toEqual(
      [],
    );
    expect(fire(e, soldier.id)).toContainEqual(
      expect.objectContaining({ type: "SUMMON_ATTACKED", targetId: target.id }),
    );
  });
  it("rival climate never upgrades this soldier", () => {
    const { e, soldier, target } = setup(false);
    applyStatus(ctxFor(e), target, "ABSOLUTE_ZERO", 3, target.id);
    expect(
      summonAttackRange(
        e.state,
        soldier,
        DEFAULT_CONTENT.summons!.snow_soldier!,
      ),
    ).toBe(1);
  });
  it("snapshot restoration retains public owner climate and the effective range", () => {
    const { e, soldier } = setup();
    const restored = GameEngine.fromSnapshot(
      JSON.parse(JSON.stringify(e.state)),
      e.content,
      e.scenario,
    );
    expect(
      summonAttackRange(
        restored.state,
        unit(restored, soldier.id),
        DEFAULT_CONTENT.summons!.snow_soldier!,
      ),
    ).toBe(2);
    expect(fire(restored, soldier.id)).toContainEqual(
      expect.objectContaining({ type: "SNOWBALL_FIRED" }),
    );
  });
  it("previously admitted rules and other summons retain original range", () => {
    const { e, soldier } = setup();
    delete mutable(e).resonanceRules;
    expect(
      summonAttackRange(
        e.state,
        soldier,
        DEFAULT_CONTENT.summons!.snow_soldier!,
      ),
    ).toBe(1);
    expect(
      summonAttackRange(
        { ...e.state, resonanceRules: 1 },
        { ...soldier, defId: "wolf" },
        { attackRange: 1 },
      ),
    ).toBe(1);
  });
  it.each(["DUEL", "RANKED"] as const)(
    "online %s projection and reconnect retain owner-scoped range",
    (mode) => {
      const l = { heroId: "mage", cards: DEFAULT_CONTENT.heroes.mage!.deck };
      const s = createDuel(
        [l, l],
        42,
        "DUEL",
        "classic",
        DEFAULT_CONTENT,
        mode === "RANKED",
      );
      const owner = s.units.find((u) => u.kind === "HERO")!;
      owner.statuses.push({ id: "ABSOLUTE_ZERO", turnsLeft: 2 });
      const soldier = {
        ...owner,
        id: "snow-test",
        kind: "SUMMON" as const,
        defId: "snow_soldier",
        summon: {
          ownerId: owner.id,
          capacityCost: 0,
          lastActedRound: 0,
          readyRound: 0,
        },
      };
      soldier.pos = p(2, 2);
      soldier.moveRange = 2;
      soldier.summon!.readyRound = 0;
      soldier.summon!.lastActedRound = -1;
      const enemy = s.units.find(
        (u) => u.kind === "HERO" && u.id !== owner.id,
      )!;
      enemy.pos = p(4, 2);
      enemy.armor = enemy.shield = 0;
      s.units.push(soldier);
      const hp = enemy.hp;
      actSummons(
        { state: s, content: DEFAULT_CONTENT, emit: () => {} },
        owner.id,
        soldier.id,
      );
      expect(enemy.hp).toBe(hp - 2);
      expect(soldier.pos).toEqual(p(2, 2));
      for (const seat of [0, 1] as const) {
        const view = JSON.parse(JSON.stringify(duelView(s, seat)));
        expect(
          summonAttackRange(
            view,
            view.units.find((u: { id: string }) => u.id === soldier.id),
            DEFAULT_CONTENT.summons!.snow_soldier!,
          ),
        ).toBe(2);
      }
    },
  );
});
