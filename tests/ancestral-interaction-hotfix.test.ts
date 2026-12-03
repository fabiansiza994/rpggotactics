import { it, expect } from "vitest";
import { makeEngine, mutable, setHand, unit } from "./helpers";
import {
  GameEngine,
  DEFAULT_CONTENT,
  createProfile,
  createRun,
  ASCENT_CAMPAIGN,
} from "../src/game";
import {
  storyBattle,
  STORY_CONTENT,
  STORY_RULES_CURRENT,
} from "../src/game/run/story-rules";
import {
  ancestralPlacementAt,
  ancestralPlacementOptions,
} from "../src/presentation/input/ancestralPlacement";
import { isActionableTile } from "../src/presentation/input/aim";
function pact(secret = true) {
  const e = makeEngine({ hero: { heroId: "summoner", pos: { x: 0, y: 2 } } }),
    s = mutable(e);
  s.player.energy = 4;
  s.units.find((u) => u.id === s.player.heroId)!.hp = 10;
  setHand(e, [
    "anubis_pact",
    ...(secret ? ["judgment_blessing"] : []),
    "barrier",
  ]);
  s.player.deck = [{ uid: "material", cardId: "ritual_essence" }];
  expect(
    e.dispatch({
      type: "PLAY_CARD",
      cardUid: s.player.hand[0]!.uid,
      target: null,
    }).ok,
  ).toBe(true);
  expect(e.dispatch({ type: "RESOLVE_CARD_CHOICE", choiceUid: "PAY" }).ok).toBe(
    true,
  );
  while (mutable(e).player.hand.length < e.state.player.maxHandSize)
    mutable(e).player.hand.push({
      uid: "filler" + e.state.player.hand.length,
      cardId: "barrier",
    });
  return e;
}
for (const secret of [false, true])
  it(
    "Anubis adds a material above the former cap without discarding; secret=" +
      secret,
    () => {
      let e = pact(secret);
      while (mutable(e).player.hand.length < 9)
        mutable(e).player.hand.push({
          uid: "extra" + e.state.player.hand.length,
          cardId: "barrier",
        });
      e = GameEngine.fromSnapshot(
        structuredClone(mutable(e)),
        e.content,
        e.scenario,
      );
      const hp = unit(e, e.state.player.heroId).hp,
        energy = e.state.player.energy;
      expect(
        e.dispatch({ type: "RESOLVE_CARD_CHOICE", choiceUid: "material" }).ok,
      ).toBe(true);
      expect(e.state.player.hand).toHaveLength(10);
      expect(e.state.player.hand.some((c) => c.uid === "material")).toBe(true);
      expect(e.state.player.discard.some((c) => c.uid === "material")).toBe(
        false,
      );
      expect(e.state.player.pendingCardChoice).toBeUndefined();
      expect(unit(e, e.state.player.heroId).hp).toBe(hp + (secret ? 1 : -1));
      expect(e.state.player.energy).toBe(energy);
      expect(
        e.dispatch({ type: "RESOLVE_CARD_CHOICE", choiceUid: "material" }).ok,
      ).toBe(false);
    },
  );
it("one-HP Anubis with Blessing can search above the former cap and heals once", () => {
  const e = pact();
  unit(e, e.state.player.heroId).hp = 1;
  expect(
    e.dispatch({ type: "RESOLVE_CARD_CHOICE", choiceUid: "material" }).ok,
  ).toBe(true);
  expect(unit(e, e.state.player.heroId).hp).toBe(2);
  expect(e.state.player.anubisPact).toBeTruthy();
});
it("board placement consumes the exact authoritative tile option and ignores illegal tiles", () => {
  const e = makeEngine(),
    s = mutable(e);
  s.player.pendingCardChoice = {
    kind: "ANCESTRAL",
    ancestralStage: "PLACE",
    sourceCardId: "spectral_shadow",
    sourceCardUid: "source",
    allowKeep: false,
    options: [{ uid: "server-tile", position: { x: 1, y: 2 } }],
  };
  expect(ancestralPlacementOptions(e.state)).toHaveLength(1);
  expect(ancestralPlacementAt(e.state, { x: 1, y: 2 })!.uid).toBe(
    "server-tile",
  );
  expect(isActionableTile(e, null, { x: 1, y: 2 })).toBe(true);
  expect(isActionableTile(e, null, { x: 2, y: 2 })).toBe(false);
});
it("previous Story encounters retain the production engine, new admissions carry the hand-choice marker", () => {
  const p = createProfile(STORY_CONTENT),
    r = createRun(ASCENT_CAMPAIGN, STORY_CONTENT, 91, "mage");
  expect(
    storyBattle("ancestral-secrets-2", p, r, 91).state.deferredHandLimitRules,
  ).toBeUndefined();
  expect(
    storyBattle(STORY_RULES_CURRENT, p, r, 91).state.deferredHandLimitRules,
  ).toBe(1);
  expect(DEFAULT_CONTENT.deferredHandLimitRules).toBe(1);
});
