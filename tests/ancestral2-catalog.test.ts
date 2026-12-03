import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ANCESTRAL_CARDS } from "../src/game/data/ancestral-secrets";
import { ANCESTRAL_V2_CARDS } from "../src/game/data/ancestral-secrets-2";
import { DEFAULT_CONTENT, DECK_RULES } from "../src/game";
import { copyLimit, validateDeck } from "../src/game/collection/deck-rules";
import { COMPETITIVE_DECK_RULES } from "../src/game/collection/deck-formats";
import { FINAL_CARD_ART } from "../src/presentation/assets/paintedAssets";
const costs = {
  spectral_shadow: 4,
  ritual_essence: 0,
  ancestral_vitality: 2,
  ancestral_fury: 3,
  ancestral_return: 2,
  soul_usurpation: 4,
  ancient_blood_curse: 3,
  soul_vessel: 3,
  anubis_pact: 2,
  judgment_blessing: 2,
};
it("all ten approved energy costs are exact; original six costs remain unchanged", () => {
  expect(
    Object.fromEntries(ANCESTRAL_V2_CARDS.map((c) => [c.id, c.cost])),
  ).toEqual(costs);
  expect(
    ANCESTRAL_CARDS.filter((c) => c.ritualSupport).map((c) => [c.id, c.cost]),
  ).toEqual([
    ["rites_grimoire", 1],
    ["arcane_compass", 1],
    ["ritual_echoes", 2],
    ["oracle_vision", 1],
    ["ceremonial_pact", 2],
    ["ritual_resonance", 1],
  ]);
  expect(DEFAULT_CONTENT.cards.soul_usurpation!.rarity).toBe("LEGENDARY");
});
for (const c of ANCESTRAL_CARDS)
  it(
    c.id +
      " validates saved deck caps without deleting owned copies or mutating deck",
    () => {
      const expected = ["anubis_pact", "judgment_blessing"].includes(c.id)
        ? 1
        : 2;
      for (const rules of [DECK_RULES, COMPETITIVE_DECK_RULES]) {
        expect(copyLimit(c, rules)).toBe(expected);
        for (let count = 1; count <= 3; count++) {
          const deck = [{ cardId: c.id, count }],
            before = structuredClone(deck),
            issues = validateDeck(
              deck,
              "mage",
              () => 25,
              DEFAULT_CONTENT,
              rules,
            );
          expect(issues.some((i) => i.code === "COPY_LIMIT")).toBe(
            count > expected,
          );
          expect(deck).toEqual(before);
        }
      }
    },
  );
it("every card maps to a unique real panoramic PNG without changing unrelated painting keys", () => {
  const paths = new Set<string>();
  for (const c of ANCESTRAL_CARDS) {
    const path = FINAL_CARD_ART[c.id]!;
    expect(path).toContain("/ancestral-secrets-2/cards/");
    paths.add(path);
    const bytes = readFileSync(new URL("../public" + path, import.meta.url));
    expect(bytes.subarray(1, 4).toString()).toBe("PNG");
    const w = bytes.readUInt32BE(16),
      h = bytes.readUInt32BE(20);
    expect(w / h).toBeGreaterThan(1.7);
    expect(w / h).toBeLessThan(1.85);
    expect(w).toBeGreaterThanOrEqual(1600);
  }
  expect(paths.size).toBe(16);
  expect(FINAL_CARD_ART.fireball ?? "").not.toContain("ancestral-secrets-2");
});
