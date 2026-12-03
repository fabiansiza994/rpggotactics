import { it, expect } from "vitest";
import { makeEngine, mutable, ctxFor, unit } from "./helpers";
import { spawnSummon, summonUsage } from "../src/game/domain/summons/summons";
import { DEFAULT_CONTENT } from "../src/game";
for (const [id, move] of [
  ["ancient_turtle", 3],
  ["ancient_wolf", 4],
  ["primordial_dragon", 2],
] as const)
  it(
    id +
      " occupies zero capacity with approved movement while historical admissions remain unchanged",
    () => {
      const e = makeEngine({
          hero: { heroId: "summoner", pos: { x: 0, y: 2 } },
        }),
        s = mutable(e),
        owner = unit(e, s.player.heroId);
      const u = spawnSummon(ctxFor(e), owner, id, { x: 1, y: 2 })!;
      expect(u.moveRange).toBe(move);
      expect(u.summon!.capacityCost).toBe(0);
      expect(summonUsage(s, owner.id)).toBe(0);
      const old = makeEngine({
        hero: { heroId: "summoner", pos: { x: 0, y: 2 } },
      });
      delete mutable(old).ancestralRules;
      const o = unit(old, old.state.player.heroId),
        before = spawnSummon(ctxFor(old), o, id, { x: 1, y: 2 })!;
      expect(before.summon!.capacityCost).toBe(2);
      expect(before.moveRange).toBe(
        id === "ancient_turtle" ? 1 : id === "ancient_wolf" ? 3 : 2,
      );
    },
  );
it("ordinary summons retain their original capacity and motion", () => {
  expect(DEFAULT_CONTENT.summons!.ancient_turtle!.damage).toBe(3);
  expect(DEFAULT_CONTENT.summons!.ancient_wolf!.damage).toBe(4);
  const e = makeEngine({ hero: { heroId: "summoner", pos: { x: 0, y: 2 } } }),
    owner = unit(e, e.state.player.heroId),
    u = spawnSummon(ctxFor(e), owner, "chicken", { x: 1, y: 2 })!;
  expect(u.summon!.capacityCost).toBe(
    DEFAULT_CONTENT.summons!.chicken!.capacityCost,
  );
});
