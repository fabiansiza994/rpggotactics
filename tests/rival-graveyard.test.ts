import { it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createDuel,
  applyDuel,
  duelView,
  validateLoadout,
} from "../src/game/pvp/duel";
import { createProfile, DEFAULT_CONTENT } from "../src/game";
import { BattlePileBank } from "../src/presentation/battle/BattlePileZones";
it("reuses the live public rival graveyard bank with an explicit visible caption", () => {
  const profile = createProfile(DEFAULT_CONTENT);
  let state = createDuel(
    [validateLoadout(profile, "mage"), validateLoadout(profile, "mage")],
    7,
  );
  state.player.energy = 20;
  state.player.hand = [
    { uid: "played-incarnation", cardId: "thunder_incarnation" },
    { uid: "PRIVATE_HAND_SENTINEL", cardId: "fireball" },
  ];
  state.player.deck = [{ uid: "PRIVATE_DECK_SENTINEL", cardId: "blink" }];
  state = applyDuel(state, {
    type: "PLAY_CARD",
    cardUid: "played-incarnation",
    target: null,
  }).state;
  const seat = state.duel!.active === 0 ? 1 : 0,
    view = duelView(state, seat);
  const html = renderToStaticMarkup(
    createElement(BattlePileBank, {
      state: view,
      content: DEFAULT_CONTENT,
      opponent: true,
    }),
  );
  expect(html).toContain("Cementerio");
  expect(html).toContain("Rival cementerio: 1 cartas");
  expect(html).not.toMatch(/PRIVATE_HAND_SENTINEL|PRIVATE_DECK_SENTINEL/);
  expect(
    view.publicDiscardZones!.find((z) => z.heroId !== view.player.heroId)!
      .cards,
  ).toContainEqual({
    uid: "played-incarnation",
    cardId: "thunder_incarnation",
  });
  expect(view.player.deck).toEqual([]);
  expect(view.rngState).toBe(0);
});
it("own graveyard bank remains visible with authoritative live counts", () => {
  const profile = createProfile(DEFAULT_CONTENT);
  const state = createDuel(
    [validateLoadout(profile, "mage"), validateLoadout(profile, "mage")],
    7,
  );
  state.player.discard = [{ uid: "public", cardId: "barrier" }];
  const view = duelView(state, state.duel!.active);
  const html = renderToStaticMarkup(
    createElement(BattlePileBank, { state: view, content: DEFAULT_CONTENT }),
  );
  expect(html).toContain("Tú cementerio: 1 cartas");
  expect(html).toContain("Cementerio");
});
