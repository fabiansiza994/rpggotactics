import { it, expect } from "vitest";
import {
  DEFAULT_CONTENT,
  GameEngine,
  createProfile,
  createRun,
  ASCENT_CAMPAIGN,
  type GameEvent,
  type Command,
} from "../src/game";
import {
  createDuel,
  applyDuel,
  duelView,
  duelEvents,
  DUEL_SCENARIO,
} from "../src/game/pvp/duel";
import {
  CONTENT_RELEASE,
  supportsRoomRelease,
} from "../src/game/pvp/content-release";
import { endTurn, makeEngine, mutable, ctxFor, unit, setHand } from "./helpers";
import { spawnSummon, summonUsage } from "../src/game/domain/summons/summons";
import {
  recordRitualInvocation,
  ancestralTurnStart,
  ancestralTurnEnd,
  returnableInvocations,
} from "../src/game/domain/rituals/ancestral";
import { dealDamage, defeatUnit } from "../src/game/domain/combat/damage";
import { startFactionTurn } from "../src/game/domain/turn/turn-flow";
import {
  tickStatuses,
  applyStatus,
} from "../src/game/domain/statuses/status-rules";
import { botObservation, planBot } from "../src/game/ai/ranked-bot";
import { botIdentity } from "../src/game/ai/ranked-bot-policy";
import {
  storyBattle,
  storyCanonicalProof,
  STORY_CONTENT,
  STORY_RULES_CURRENT,
} from "../src/game/run/story-rules";
import { parseCommand } from "../src/game/run/verify";
import { validCommand } from "../server/src/pvp";
import { ANCESTRAL_V2_CARDS } from "../src/game/data/ancestral-secrets-2";
const card = (cardId: string, uid = cardId) => ({ cardId, uid });
function duel(secret = false) {
  const load = {
    heroId: "summoner",
    cards: DEFAULT_CONTENT.heroes.summoner!.deck,
  };
  const s = createDuel(
    [load, load],
    43,
    "DUEL",
    "classic",
    DEFAULT_CONTENT,
    true,
  );
  s.player.energy = s.player.maxEnergy = 10;
  s.player.hand = [
    card("anubis_pact", "pact"),
    ...(secret ? [card("judgment_blessing", "HIDDEN_JUDGMENT")] : []),
  ];
  s.player.deck = Array.from({ length: 30 }, (_, i) =>
    card(i % 2 ? "ritual_essence" : "barrier", "deck" + i),
  );
  s.duel!.other.hand = [];
  const hero = s.units.find((u) => u.id === s.player.heroId)!;
  hero.hp = 10;
  return s;
}
const apply = (s: ReturnType<typeof duel>, c: Command) =>
  applyDuel(s, c, DEFAULT_CONTENT);
const castPact = (s: ReturnType<typeof duel>) =>
  apply(s, { type: "PLAY_CARD", cardUid: "pact", target: null }).state;
const choose = (s: ReturnType<typeof duel>, uid: string | null) =>
  apply(s, { type: "RESOLVE_CARD_CHOICE", choiceUid: uid });
function nextOwn(s: ReturnType<typeof duel>) {
  const owner = s.player.heroId;
  for (let n = 0; n < 2; n++) s = apply(s, endTurn(s)).state;
  expect(s.player.heroId).toBe(owner);
  return s;
}
function completePayment(s: ReturnType<typeof duel>) {
  s = choose(s, "PAY").state;
  return choose(s, s.player.pendingCardChoice!.options[0]!.uid);
}
it.each([false, true])(
  "Anubis recurs at the next own start with no repeat energy cost, secret=%s",
  (secret) => {
    let s = castPact(duel(secret));
    const owner = s.player.heroId;
    s = completePayment(s).state;
    expect(s.units.find((u) => u.id === owner)!.hp).toBe(secret ? 11 : 9);
    s = nextOwn(s);
    expect(s.player.pendingCardChoice?.ancestralStage).toBe("PACT_PAY");
    const energy = s.player.energy;
    s = completePayment(s).state;
    expect(s.player.energy).toBe(energy);
    expect(s.units.find((u) => u.id === owner)!.hp).toBe(secret ? 12 : 8);
    expect(s.player.hand.some((c) => c.uid === "pact")).toBe(true);
  },
);
it.each(["HAND", "DECK", "DISCARD"] as const)(
  "hidden restoration is conditioned on the Blessing actual zone=%s",
  (zone) => {
    let s = duel(zone === "HAND");
    if (zone === "DECK")
      s.player.deck.push(card("judgment_blessing", "HIDDEN_JUDGMENT"));
    if (zone === "DISCARD")
      s.player.discard.push(card("judgment_blessing", "HIDDEN_JUDGMENT"));
    s = completePayment(castPact(s)).state;
    expect(s.units.find((u) => u.id === s.player.heroId)!.hp).toBe(
      zone === "HAND" ? 11 : 9,
    );
  },
);
it("playing Blessing ends the passive interaction immediately without spending energy for the earlier passive heal", () => {
  let s = completePayment(castPact(duel(true))).state;
  const owner = s.player.heroId,
    before = s.player.energy;
  s = apply(s, {
    type: "PLAY_CARD",
    cardUid: "HIDDEN_JUDGMENT",
    target: null,
  }).state;
  expect(s.player.energy).toBe(before - 2);
  s = nextOwn(s);
  s = completePayment(s).state;
  expect(s.units.find((u) => u.id === owner)!.hp).toBe(10);
  expect(s.player.discard.some((c) => c.cardId === "judgment_blessing")).toBe(
    true,
  );
});
it("secret healing is capped and a full-life champion still searches", () => {
  let s = duel(true);
  const h = s.units.find((u) => u.id === s.player.heroId)!;
  h.hp = h.maxHp;
  const hp = h.hp;
  const out = completePayment(castPact(s));
  s = out.state;
  expect(s.units.find((u) => u.id === s.player.heroId)!.hp).toBe(hp);
  expect(out.events.some((e) => e.type === "CARD_TRANSFERRED")).toBe(true);
  expect(out.events.some((e) => e.type === "UNIT_HEALED")).toBe(false);
});
it.each([false, true])(
  "one HP breaks normal payment but permits hidden restoration, secret=%s",
  (secret) => {
    let s = duel(secret);
    s.units.find((u) => u.id === s.player.heroId)!.hp = 1;
    s = castPact(s);
    if (secret) {
      s = completePayment(s).state;
      expect(s.units.find((u) => u.id === s.player.heroId)!.hp).toBe(2);
    } else {
      expect(s.player.anubisPact).toBeUndefined();
      expect(s.player.pendingCardChoice).toBeUndefined();
      expect(s.player.discard.some((c) => c.uid === "pact")).toBe(true);
    }
    expect(s.player.energy).toBe(8);
  },
);
it("no material on the next own start breaks the pact before healing or a paid choice", () => {
  let s = completePayment(castPact(duel(true))).state;
  const owner = s.player.heroId,
    hp = s.units.find((u) => u.id === owner)!.hp;
  s.player.deck = Array.from({ length: 20 }, (_, i) =>
    card("barrier", "normal" + i),
  );
  s = nextOwn(s);
  expect(s.player.anubisPact).toBeUndefined();
  expect(s.player.pendingCardChoice).toBeUndefined();
  expect(s.units.find((u) => u.id === owner)!.hp).toBe(hp);
  expect(s.player.discard.some((c) => c.uid === "pact")).toBe(true);
});
it("material results and HP are public, but Blessing identity and all private choices remain hidden", () => {
  let s = duel(true);
  const rival = (1 - s.duel!.active) as 0 | 1;
  s = castPact(s);
  for (const snapshot of [s, choose(s, "PAY").state]) {
    const v = duelView(snapshot, rival, DEFAULT_CONTENT);
    expect(JSON.stringify(v)).not.toContain("HIDDEN_JUDGMENT");
    expect(JSON.stringify(v)).not.toContain("judgment_blessing");
    expect(v.player.pendingCardChoice).toBeUndefined();
    expect(v.rngState).toBe(0);
  }
  const out = completePayment(s),
    events = duelEvents(out.state, rival, out.events);
  expect(events.some((e) => e.type === "UNIT_HEALED")).toBe(true);
  expect(events.some((e) => e.type === "RITUAL_CARD_REVEALED")).toBe(true);
  expect(JSON.stringify(events)).not.toContain("judgment_blessing");
  expect(JSON.stringify(events)).not.toContain("HIDDEN_JUDGMENT");
});
it("reconnection at the material choice retains the same paid opportunity and cannot duplicate the result", () => {
  let s = choose(castPact(duel(true)), "PAY").state;
  const e = GameEngine.fromSnapshot(
      structuredClone(s),
      DEFAULT_CONTENT,
      DUEL_SCENARIO,
    ),
    uid = e.state.player.pendingCardChoice!.options[0]!.uid;
  expect(e.dispatch({ type: "RESOLVE_CARD_CHOICE", choiceUid: uid }).ok).toBe(
    true,
  );
  const done = JSON.stringify(e.state);
  expect(e.dispatch({ type: "RESOLVE_CARD_CHOICE", choiceUid: uid }).ok).toBe(
    false,
  );
  expect(JSON.stringify(e.state)).toBe(done);
  s = structuredClone(e.state);
  expect(s.player.hand.filter((c) => c.uid === uid)).toHaveLength(1);
});
it("pact is removed from bank state immediately when its physical card leaves hand", () => {
  let s = completePayment(castPact(duel())).state;
  const source = s.player.hand.findIndex((c) => c.uid === "pact");
  s.player.discard.push(s.player.hand.splice(source, 1)[0]!);
  s = apply(s, endTurn(s)).state;
  expect(s.duel!.other.anubisPact).toBeUndefined();
});
it("historical pact search retains its admitted hand-overflow behavior", () => {
  const s = choose(castPact(duel()), "PAY").state;
  delete s.deferredHandLimitRules;
  const p = s.player;
  while (p.hand.length < p.maxHandSize)
    p.hand.push(card("barrier", "full" + p.hand.length));
  const uid = p.pendingCardChoice!.options[0]!.uid,
    out = choose(s, uid);
  expect(out.state.player.hand).toHaveLength(p.maxHandSize);
  expect(out.state.player.discard.filter((c) => c.uid === uid)).toHaveLength(1);
  expect(out.events.filter((e) => e.type === "DECK_SHUFFLED")).toHaveLength(1);
});
it("Ranked planner resolves the pact without inspecting the rival hand or RNG", () => {
  let s = castPact(duel(true));
  for (let i = 0; i < 2; i++) {
    const obs = botObservation(s, s.duel!.active, DEFAULT_CONTENT),
      plan = planBot(obs, DEFAULT_CONTENT, botIdentity("ancestral2", 0, 5));
    expect(plan.command.type).toBe("RESOLVE_CARD_CHOICE");
    s = apply(s, plan.command).state;
  }
  expect(s.player.pendingCardChoice).toBeUndefined();
  expect(s.player.anubisPact).toBeTruthy();
});
it("new protocol and Story freeze retain the exact six-card production engine for previous encounters", () => {
  const profile = createProfile(STORY_CONTENT),
    run = createRun(ASCENT_CAMPAIGN, STORY_CONTENT, 71, "mage");
  const old = storyBattle("ancestral-support-1", profile, run, 71),
    fresh = storyBattle(STORY_RULES_CURRENT, profile, run, 71);
  expect(old.content.cards.rites_grimoire).toBeTruthy();
  expect(old.content.cards.spectral_shadow).toBeUndefined();
  expect(old.state.ancestralRules).toBeUndefined();
  expect(fresh.state.ancestralRules).toBe(2);
  expect(supportsRoomRelease("ancestral-support-1", CONTENT_RELEASE)).toBe(
    false,
  );
  expect(supportsRoomRelease(CONTENT_RELEASE, "ancestral-support-1")).toBe(
    true,
  );
});
it("new material commands survive canonical replay and reject a forged material group", () => {
  const command = {
    type: "COMMIT_RITUAL_PIECE",
    cardUid: "essence",
    ritualId: "resonance-network",
  };
  expect(validCommand(command)).toBe(true);
  expect(parseCommand(command)).toEqual(command);
  expect(
    JSON.parse(
      storyCanonicalProof(STORY_RULES_CURRENT, {
        encounterId: "test",
        seed: 3,
        commands: [command],
      })!,
    ).commands,
  ).toEqual([command]);
  expect(validCommand({ ...command, ritualId: "forged" })).toBe(false);
  expect(parseCommand({ ...command, ritualId: "forged" })).toBeNull();
});
it("a normal card can never be used as a universal network material", () => {
  const e = makeEngine(),
    s = mutable(e);
  s.player.hand = [card("barrier", "fake")];
  const before = JSON.stringify(s);
  expect(
    e.dispatch({
      type: "COMMIT_RITUAL_PIECE",
      cardUid: "fake",
      ritualId: "resonance-network",
    }).ok,
  ).toBe(false);
  expect(JSON.stringify(e.state)).toBe(before);
});
it("universal network material needs the principal Tower, then consumes the normal build resources without a spell activation", () => {
  const e = makeEngine(),
    s = mutable(e);
  s.player.hand = [
    card("ritual_essence", "essence"),
    card("resonance_tower", "principal"),
  ];
  expect(
    e.dispatch({
      type: "COMMIT_RITUAL_PIECE",
      cardUid: "essence",
      ritualId: "resonance-network",
    }).ok,
  ).toBe(false);
  expect(
    e.dispatch({ type: "PLAY_CARD", cardUid: "principal", target: null }).ok,
  ).toBe(true);
  mutable(e).round++;
  mutable(e).player.energy = 3;
  mutable(e).player.movePoints = 2;
  const out = e.dispatch({
    type: "COMMIT_RITUAL_PIECE",
    cardUid: "essence",
    ritualId: "resonance-network",
  });
  expect(out.ok).toBe(true);
  expect(e.state.player.energy).toBe(0);
  expect(e.state.player.movePoints).toBe(0);
  expect(e.state.resonanceNetworks?.[s.player.heroId]?.usedCardUids).toEqual([
    "principal",
    "essence",
  ]);
  expect(out.events.some((x) => x.type === "CARD_PLAYED")).toBe(false);
});
it("all ten new cards reject old snapshot markers rather than changing historical games", () => {
  for (const def of ANCESTRAL_V2_CARDS) {
    const e = makeEngine(),
      s = mutable(e);
    delete s.ancestralRules;
    s.player.energy = 10;
    s.player.hand = [card(def.id, "spell")];
    expect(
      e.dispatch({ type: "PLAY_CARD", cardUid: "spell", target: null }).ok,
    ).toBe(false);
  }
});
it("same-turn start retries do not repeat vessel absorption or permanent poison", () => {
  const e = makeEngine({ hero: { heroId: "summoner", pos: { x: 0, y: 2 } } }),
    s = mutable(e),
    owner = unit(e, s.player.heroId),
    enemy = unit(e, "orc-1");
  enemy.summonCapacityBonus = 5;
  const target = spawnSummon(ctxFor(e), enemy, "ancient_wolf", { x: 4, y: 2 })!;
  recordRitualInvocation(ctxFor(e), "ancestral_wolf", [], [target.id]);
  const vessel = spawnSummon(ctxFor(e), owner, "soul_vessel", { x: 1, y: 1 })!;
  vessel.soulVessel = {
    targetId: target.id,
    energy: 0,
    lastOwnTurn: s.player.ancestralOwnTurns ?? 0,
  };
  s.round++;
  startFactionTurn(ctxFor(e), "PLAYER");
  const hp = target.hp,
    energy = vessel.soulVessel.energy;
  startFactionTurn(ctxFor(e), "PLAYER");
  expect(target.hp).toBe(hp);
  expect(vessel.soulVessel.energy).toBe(energy);
  applyStatus(ctxFor(e), target, "POISONED", 1, owner.id);
  target.statuses.find((x) => x.id === "POISONED")!.permanent = true;
  tickStatuses(ctxFor(e), target, "TURN_START");
  const after = target.hp;
  tickStatuses(ctxFor(e), target, "TURN_START");
  expect(target.hp).toBe(after);
});
it("destroyed or invalid target stops vessel absorption permanently without switching targets", () => {
  const e = makeEngine({ hero: { heroId: "summoner", pos: { x: 0, y: 2 } } }),
    s = mutable(e),
    owner = unit(e, s.player.heroId),
    enemy = unit(e, "orc-1");
  enemy.summonCapacityBonus = 5;
  const target = spawnSummon(ctxFor(e), enemy, "ancient_wolf", { x: 4, y: 2 })!;
  recordRitualInvocation(ctxFor(e), "ancestral_wolf", [], [target.id]);
  const vessel = spawnSummon(ctxFor(e), owner, "soul_vessel", { x: 1, y: 1 })!;
  vessel.soulVessel = {
    targetId: target.id,
    energy: 2,
    lastOwnTurn: s.player.ancestralOwnTurns ?? 0,
  };
  defeatUnit(ctxFor(e), target);
  s.round++;
  ancestralTurnStart(ctxFor(e), "PLAYER");
  expect(vessel.soulVessel.energy).toBe(2);
  expect(vessel.soulVessel.targetId).toBe("");
});
it("scene removal of a living vessel never explodes; destroyed adjacent vessels terminate a finite chain", () => {
  const e = makeEngine({ hero: { heroId: "summoner", pos: { x: 0, y: 2 } } }),
    s = mutable(e),
    owner = unit(e, s.player.heroId),
    events: GameEvent[] = [];
  const a = spawnSummon(ctxFor(e), owner, "soul_vessel", { x: 1, y: 1 })!;
  a.soulVessel = { targetId: "none", energy: 5, lastOwnTurn: 0 };
  defeatUnit(ctxFor(e, events), a);
  expect(
    events.some((x) => x.type === "ANCESTRAL_TRIGGER" && x.kind === "EXPLODE"),
  ).toBe(false);
  const b = spawnSummon(ctxFor(e), owner, "soul_vessel", { x: 2, y: 1 })!,
    c = spawnSummon(ctxFor(e), owner, "soul_vessel", { x: 3, y: 1 })!;
  for (const u of [b, c]) {
    u.hp = 4;
    u.soulVessel = { targetId: "none", energy: 5, lastOwnTurn: 0 };
  }
  dealDamage(ctxFor(e, events), b, 10, owner.id, "ARCANE");
  expect(
    events.filter(
      (x) => x.type === "ANCESTRAL_TRIGGER" && x.kind === "EXPLODE",
    ),
  ).toHaveLength(2);
  expect(s.units.some((x) => x.id === b.id || x.id === c.id)).toBe(false);
});
it("a stolen ritual death releases both capacity reservations and cannot reappear after expiry", () => {
  const e = makeEngine({ hero: { heroId: "summoner", pos: { x: 0, y: 2 } } }),
    s = mutable(e),
    enemy = unit(e, "orc-1");
  enemy.summonCapacityBonus = 5;
  const u = spawnSummon(ctxFor(e), enemy, "ancient_wolf", { x: 4, y: 2 })!;
  recordRitualInvocation(ctxFor(e), "ancestral_wolf", [], [u.id]);
  setHand(e, ["soul_usurpation"]);
  s.player.energy = 4;
  e.dispatch({
    type: "PLAY_CARD",
    cardUid: e.state.player.hand[0]!.uid,
    target: u.pos,
  });
  const live = mutable(e).units.find((x) => x.id === u.id)!;
  defeatUnit(ctxFor(e), live);
  for (let i = 0; i < 6; i++) {
    mutable(e).round++;
    ancestralTurnStart(ctxFor(e), "PLAYER");
    ancestralTurnEnd(ctxFor(e), "PLAYER");
  }
  expect(e.state.units.some((x) => x.id === u.id)).toBe(false);
  expect(summonUsage(e.state, "orc-1")).toBe(0);
  expect(summonUsage(e.state, e.state.player.heroId)).toBe(0);
});
it("zero-capacity rituals can be controlled by a champion without summon slots", () => {
  const e = makeEngine(),
    s = mutable(e),
    enemy = unit(e, "orc-1");
  enemy.summonCapacityBonus = 5;
  const u = spawnSummon(ctxFor(e), enemy, "ancient_wolf", { x: 4, y: 2 })!;
  recordRitualInvocation(ctxFor(e), "ancestral_wolf", [], [u.id]);
  setHand(e, ["soul_usurpation"]);
  s.player.energy = 4;
  expect(
    e.dispatch({
      type: "PLAY_CARD",
      cardUid: e.state.player.hand[0]!.uid,
      target: u.pos,
    }).ok,
  ).toBe(true);
  expect(e.state.units.find((x) => x.id === u.id)!.summon!.ownerId).toBe(
    s.player.heroId,
  );
  expect(e.state.player.energy).toBe(0);
  expect(summonUsage(e.state, s.player.heroId)).toBe(0);
});
it("a material retrieved from the grave cannot be returned again for its old invocation after being played normally", () => {
  const e = makeEngine({ hero: { heroId: "summoner", pos: { x: 0, y: 2 } } }),
    s = mutable(e);
  s.player.discard = [card("rune_stone", "used")];
  recordRitualInvocation(
    ctxFor(e),
    "ancestral_shell",
    [card("rune_stone", "used")],
    [],
  );
  s.player.energy = 10;
  setHand(e, ["ritual_echoes"]);
  expect(
    e.dispatch({
      type: "PLAY_CARD",
      cardUid: e.state.player.hand[0]!.uid,
      target: null,
    }).ok,
  ).toBe(true);
  expect(
    e.dispatch({ type: "RESOLVE_CARD_CHOICE", choiceUid: "used" }).ok,
  ).toBe(true);
  const restored = e.state.player.hand.find((x) => x.uid === "used")!;
  expect(restored.ritualMaterialInvocationId).toBeUndefined();
  mutable(e).player.discard.push(
    mutable(e).player.hand.splice(
      mutable(e).player.hand.findIndex((x) => x.uid === "used"),
      1,
    )[0]!,
  );
  expect(returnableInvocations(e.state)).toHaveLength(0);
});
