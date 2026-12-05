import { it, expect } from "vitest";
import { DEFAULT_CONTENT, GameEngine } from "../src/game";
import {
  createLegendaryDuel,
  applyLegendaryTurn,
} from "../src/game/legendary/combat";
import {
  legendaryContent,
  LEGENDARY_PROTOCOL,
} from "../src/game/legendary/definitions";
import { duelView, DUEL_SCENARIO } from "../src/game/pvp/duel";
import {
  canRunRoomRules,
  supportsRoomRelease,
} from "../src/game/pvp/content-release";
import { compileTimeline } from "../src/presentation/vfx/spellTimeline";
import { missingRivalZone } from "../src/game/domain/cards/rival-zones";
import { readFileSync } from "node:fs";
it("announced areas become existing hatched tactical previews after reconnect", () => {
  let g = createLegendaryDuel(
    { heroId: "mage", cards: DEFAULT_CONTENT.heroes.mage!.deck },
    "abyss_phantom",
    0,
    1,
    DEFAULT_CONTENT,
  );
  if (g.duel!.active !== 1) {
    g.duel!.active = 1;
    [g.player, g.duel!.other] = [g.duel!.other, g.player];
    for (const u of g.units)
      u.faction = u.faction === "PLAYER" ? "ENEMY" : "PLAYER";
  }
  g.units.find((u) => u.id === "champion-a")!.pos = { x: 2, y: 2 };
  g.units.find((u) => u.id === "champion-b")!.pos = { x: 5, y: 2 };
  delete g.legendary!.immediateAttacks; // Reconnection of already admitted historical rooms.
  g = applyLegendaryTurn(g, DEFAULT_CONTENT).state;
  const view = duelView(g, 0, legendaryContent(DEFAULT_CONTENT)),
    e = GameEngine.fromSnapshot(
      JSON.parse(JSON.stringify(view)),
      DEFAULT_CONTENT,
      DUEL_SCENARIO,
    );
  expect(e.getIntentPreviews()[0]!.threatTiles).toEqual(
    g.legendary!.announced!.tiles,
  );
});
it("rival-zone card cannot create a hand or deck on the boss", () => {
  const g = createLegendaryDuel(
      { heroId: "mage", cards: DEFAULT_CONTENT.heroes.mage!.deck },
      "ogre_king",
      0,
      1,
      DEFAULT_CONTENT,
    ),
    view = duelView(g, 0);
  const card = Object.values(DEFAULT_CONTENT.cards).find((c) => c.handTrade)!;
  expect(card).toBeDefined();
  expect(missingRivalZone(view, card)).toBe("HAND");
});
it("new rules are explicit, existing resonance rooms stay runnable and unknown engines stay closed", () => {
  expect(
    canRunRoomRules({
      game: {},
      result: null,
      rulesRelease: "resonance-tower-1",
    }),
  ).toBe(true);
  expect(
    canRunRoomRules({
      game: { legendary: { version: LEGENDARY_PROTOCOL } },
      result: null,
      rulesRelease: LEGENDARY_PROTOCOL,
    }),
  ).toBe(true);
  expect(
    canRunRoomRules({
      game: {},
      result: null,
      rulesRelease: LEGENDARY_PROTOCOL,
    }),
  ).toBe(false);
  expect(
    canRunRoomRules({ game: {}, result: null, rulesRelease: "unknown" }),
  ).toBe(false);
  expect(supportsRoomRelease("resonance-tower-1", "resonance-tower-1")).toBe(
    true,
  );
});
it("boss anticipation, contact and HP remain on the existing ordered visual timeline", () => {
  const cue = {
    type: "LEGENDARY_ABILITY" as const,
    bossId: "abyss_phantom" as const,
    unitId: "boss",
    ability: "ABYSS_SPEAR" as const,
    stage: "EXECUTE" as const,
    pos: { x: 1, y: 1 },
    tiles: [{ x: 4, y: 1 }],
  };
  const damage = {
    type: "UNIT_DAMAGED" as const,
    unitId: "champion-a",
    sourceId: "boss",
    damageType: "ARCANE" as const,
    pos: { x: 4, y: 1 },
    rawAmount: 3,
    armorMitigated: 0,
    shieldAbsorbed: 0,
    hpLost: 3,
    hpAfter: 17,
  };
  const p = compileTimeline([cue, damage], (x) => x, false);
  const prepare = p.cues.find((c) => c.key === "legendary-prepare")!,
    impact = p.cues.find((c) => c.key === "legendary-impact")!,
    hp = p.cues.find((c) => c.event === damage)!;
  expect(prepare.at).toBe(0);
  expect(impact.at).toBe(600);
  expect(hp.at).toBeGreaterThanOrEqual(1050);
  expect(p.duration).toBeGreaterThanOrEqual(1900);
});
it("new primary VFX implementation contains sprites rather than vector substitutes", () => {
  const s = readFileSync(
    new URL("../src/presentation/vfx/LegendaryEffects.ts", import.meta.url),
    "utf8",
  );
  expect(s).toContain("new Sprite");
  expect(s).not.toMatch(/new Graphics|\.poly\(|\.circle\(|\.lineTo\(/);
});
