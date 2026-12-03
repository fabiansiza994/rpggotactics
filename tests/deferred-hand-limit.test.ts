import { it, expect } from "vitest";
import { makeEngine, mutable, setHand, unit } from "./helpers";
import { GameEngine, DEFAULT_CONTENT } from "../src/game";
import { drawCards } from "../src/game/domain/cards/deck";
import { ctxFor } from "./helpers";
import { createDuel, applyDuel, duelView } from "../src/game/pvp/duel";
function setup() {
  const e = makeEngine(),
    s = mutable(e);
  s.player.hand = Array.from({ length: 9 }, (_, i) => ({
    uid: "hand" + i,
    cardId: "barrier",
  }));
  s.player.deck = Array.from({ length: 20 }, (_, i) => ({
    uid: "deck" + i,
    cardId: "barrier",
  }));
  s.player.energy = 20;
  return e;
}
it("nine cards remain playable during the turn; normal draws can exceed the old hard cap", () => {
  const e = setup();
  drawCards(ctxFor(e), 2);
  expect(e.state.player.hand).toHaveLength(11);
  expect(e.getCardPlayability("hand0").playable).toBe(true);
  expect(e.state.player.pendingCardChoice).toBeUndefined();
});
it("ending with nine prompts for every excess card, forbids actions, and only then advances the turn", () => {
  let e = setup();
  const s = mutable(e);
  const round = s.round,
    kept = s.player.handSize ?? s.player.maxHandSize;
  expect(e.dispatch({ type: "END_TURN" }).ok).toBe(true);
  expect(e.state.round).toBe(round);
  expect(e.state.player.pendingCardChoice?.ancestralStage).toBe("DISCARD_END");
  expect(
    e.dispatch({
      type: "PLAY_CARD",
      cardUid: "hand0",
      target: unit(e, e.state.player.heroId).pos,
    }).ok,
  ).toBe(false);
  const count = 9 - kept;
  for (let i = 0; i < count; i++) {
    if (i === 1)
      e = GameEngine.fromSnapshot(
        structuredClone(mutable(e)),
        e.content,
        e.scenario,
      );
    const p = e.state.player.pendingCardChoice!;
    expect(
      e.dispatch({ type: "RESOLVE_CARD_CHOICE", choiceUid: p.options[0]!.uid })
        .ok,
    ).toBe(true);
    if (i < count - 1) expect(e.state.round).toBe(round);
  }
  expect(e.state.round).toBe(round + 1);
  expect(
    e.state.player.discard.filter((c) => c.uid.startsWith("hand")),
  ).toHaveLength(count);
});
it("classic search cards remain legal with nine cards and put the exact result in hand", () => {
  const e = setup(),
    s = mutable(e);
  s.player.hand[0] = { uid: "search", cardId: "winter_call" };
  const def = Object.values(DEFAULT_CONTENT.cards).find(
    (c) =>
      c.deckSearch &&
      !c.ritualSupport &&
      typeof c.deckSearch === "object" &&
      !c.deckSearch.conditions?.length,
  );
  expect(def).toBeTruthy();
  s.player.hand[0] = { uid: "search", cardId: def!.id };
  const target =
    typeof def!.deckSearch === "object"
      ? def!.deckSearch.targetCardId
      : "chicken";
  s.player.deck = [{ uid: "found", cardId: target }];
  expect(e.getCardPlayability("search").playable).toBe(true);
  expect(
    e.dispatch({ type: "SEARCH_SUMMON", cardUid: "search", choiceUid: "found" })
      .ok,
  ).toBe(true);
  expect(e.state.player.hand.some((c) => c.uid === "found")).toBe(true);
  expect(e.state.player.hand).toHaveLength(9);
});
it("PvP projects an oversized own hand privately and trims it before admitting the next turn", () => {
  const load = { heroId: "mage", cards: DEFAULT_CONTENT.heroes.mage!.deck };
  let s = createDuel([load, load], 42, "DUEL", "classic", DEFAULT_CONTENT);
  const seat = s.duel!.active;
  s.player.hand = Array.from({ length: 9 }, (_, i) => ({
    uid: "private" + i,
    cardId: "barrier",
  }));
  const t = s.duel!.turns;
  s = applyDuel(s, { type: "END_TURN" }, DEFAULT_CONTENT).state;
  expect(s.duel!.turns).toBe(t);
  expect(JSON.stringify(duelView(s, seat === 0 ? 1 : 0))).not.toContain(
    "private0",
  );
  while (s.player.pendingCardChoice) {
    s = applyDuel(
      s,
      {
        type: "RESOLVE_CARD_CHOICE",
        choiceUid: s.player.pendingCardChoice.options[0]!.uid,
      },
      DEFAULT_CONTENT,
    ).state;
  }
  expect(s.duel!.turns).toBe(t + 1);
  expect(s.duel!.other.hand).toHaveLength(5);
});
it('ritual support can fetch several cards above the limit without an early discard',()=>{const e=makeEngine(),s=mutable(e);s.player.hand=[{uid:'pact',cardId:'ceremonial_pact'},...Array.from({length:8},(_,i)=>({uid:'cost'+i,cardId:'barrier'}))];s.player.deck=[{uid:'ritual1',cardId:'resonance_tower'},{uid:'ritual2',cardId:'resonance_tower'}];s.player.energy=20;expect(e.dispatch({type:'PLAY_CARD',cardUid:'pact',target:null}).ok).toBe(true);for(const uid of ['cost0','ritual1','ritual2'])expect(e.dispatch({type:'RESOLVE_CARD_CHOICE',choiceUid:uid}).ok).toBe(true);expect(e.state.player.hand).toHaveLength(9);expect(e.state.player.hand.filter(c=>c.uid.startsWith('ritual'))).toHaveLength(2);expect(e.state.player.discard.some(c=>c.uid.startsWith('ritual'))).toBe(false);});
it('2v2 keeps the active seat until all excess cards are discarded',async()=>{const {teamFixture,act,bank}=await import('./team-battle.fixtures');let s=teamFixture();const seat=s.duel!.team!.active;bank(s,seat).hand=Array.from({length:9},(_,i)=>({uid:'team-hand'+i,cardId:'barrier'}));s=act(s,seat,{type:'END_TURN'}).state;expect(s.duel!.team!.active).toBe(seat);while(s.player.pendingCardChoice)s=act(s,seat,{type:'RESOLVE_CARD_CHOICE',choiceUid:s.player.pendingCardChoice.options[0]!.uid}).state;expect(s.duel!.team!.active).not.toBe(seat);expect(bank(s,seat).hand).toHaveLength(5);});
it('Anubis offers exactly one new payment on the next owner turn after every required end discard',()=>{const e=makeEngine(),s=mutable(e);setHand(e,['anubis_pact','judgment_blessing']);s.player.deck=Array.from({length:20},(_,i)=>({uid:'mat'+i,cardId:'ritual_essence'}));s.player.energy=10;e.dispatch({type:'PLAY_CARD',cardUid:s.player.hand[0]!.uid,target:null});e.dispatch({type:'RESOLVE_CARD_CHOICE',choiceUid:'PAY'});e.dispatch({type:'RESOLVE_CARD_CHOICE',choiceUid:'mat0'});while(mutable(e).player.hand.length<9)mutable(e).player.hand.push({uid:'filler'+e.state.player.hand.length,cardId:'barrier'});e.dispatch({type:'END_TURN'});while(e.state.player.pendingCardChoice?.ancestralStage==='DISCARD_END'){const option=e.state.player.pendingCardChoice.options.find(o=>o.card?.cardId==='barrier')!;expect(e.dispatch({type:'RESOLVE_CARD_CHOICE',choiceUid:option.uid}).ok).toBe(true);}expect(e.state.player.pendingCardChoice?.ancestralStage).toBe('PACT_PAY');expect(e.state.player.hand.some(c=>c.cardId==='anubis_pact')).toBe(true);});
