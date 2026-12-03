import { describe, it, expect } from "vitest";
import { makeEngine, mutable, setHand, ctxFor, unit } from "./helpers";
import { DEFAULT_CONTENT, GameEngine, type Unit } from "../src/game";
import { spawnSummon, summonUsage } from "../src/game/domain/summons/summons";
import { dealDamage, defeatUnit } from "../src/game/domain/combat/damage";
import {
  startFactionTurn,
  endFactionTurn,
} from "../src/game/domain/turn/turn-flow";
import {
  recordRitualInvocation,
  ritualGraveCount,
  returnableInvocations,
} from "../src/game/domain/rituals/ancestral";
import { attackDamage } from "../src/game/domain/combat/attack-modifiers";
import {
  removeStatus,
  tickStatuses,
  decrementStatuses,
} from "../src/game/domain/statuses/status-rules";
const copy = (cardId: string, uid = cardId) => ({ cardId, uid });
function setup(id?: string) {
  const e = makeEngine({ hero: { heroId: "summoner", pos: { x: 0, y: 2 } } }),
    s = mutable(e);
  s.player.energy = s.player.maxEnergy = 20;
  s.player.deck = Array.from({ length: 20 }, (_, i) =>
    copy("barrier", "deck" + i),
  );
  s.player.hand = id ? [copy(id, "spell")] : [];
  s.player.discard = [];
  return e;
}
const cast = (e: GameEngine, target: Unit | null = null) =>
  e.dispatch({
    type: "PLAY_CARD",
    cardUid: "spell",
    target: target?.pos ?? null,
  });
const pick = (e: GameEngine, uid: string | null) =>
  e.dispatch({ type: "RESOLVE_CARD_CHOICE", choiceUid: uid });
function summon(e: GameEngine, ritual = true, enemy = false) {
  const s = mutable(e),
    owner = enemy
      ? unit(e, "orc-1")
      : s.units.find((u) => u.id === s.player.heroId)!;
  if (enemy) owner.summonCapacityBonus = 8;
  const u = spawnSummon(
    ctxFor(e),
    owner,
    "ancient_wolf",
    enemy ? { x: 4, y: 2 } : { x: 1, y: 2 },
  )!;
  if (ritual) recordRitualInvocation(ctxFor(e), "ancestral_wolf", [], [u.id]);
  return u;
}
describe("Ancestral2 authoritative mechanics", () => {
  it.each([false, true])(
    "spectral copy and one-hop reflected damage, enemy=%s",
    (enemy) => {
      const e = setup("spectral_shadow"),
        original = summon(e, false, enemy);
      original.hp = 9;
      expect(cast(e, original).ok).toBe(true);
      expect(
        pick(e, e.state.player.pendingCardChoice!.options[0]!.uid).ok,
      ).toBe(true);
      const s = mutable(e),
        o = s.units.find((u) => u.id === original.id)!,
        shadow = s.units.find((u) => u.spectralShadow)!;
      expect(shadow.hp).toBe(5);
      expect(shadow.summon!.capacityCost).toBe(0);
      o.armor = 2;
      shadow.armor = 99;
      shadow.shield = 99;
      dealDamage(ctxFor(e), o, 4, s.player.heroId, "ARCANE");
      expect(o.hp).toBe(7);
      expect(shadow.hp).toBe(3);
      shadow.armor = 0;
      shadow.shield = 0;
      dealDamage(ctxFor(e), shadow, 3, s.player.heroId, "ARCANE");
      expect(shadow.hp).toBe(0);
      expect(o.hp).toBe(4);
      expect(o.spectralLink).toBeUndefined();
      expect(s.units.some((u) => u.id === shadow.id)).toBe(false);
    },
  );
  it("cannot copy a shadow or bind an already linked original", () => {
    const e = setup("spectral_shadow"),
      u = summon(e, false);
    cast(e, u);
    pick(e, e.state.player.pendingCardChoice!.options[0]!.uid);
    setHand(e, ["spectral_shadow"]);
    const id = e.state.player.hand[0]!.uid,
      shadow = e.state.units.find((u) => u.spectralShadow)!;
    expect(e.getValidTargets(id)).not.toContainEqual(shadow.pos);
    expect(e.getValidTargets(id)).not.toContainEqual(u.pos);
  });
  it.each(["ancestral_shell", "ancestral_wolf", "primordial_dragon"])(
    "universal materials consume physical copies for %s",
    (id) => {
      const e = setup(),
        s = mutable(e),
        r = DEFAULT_CONTENT.rituals![id]!;
      s.player.altar = r.pieces.map((_, i) =>
        copy("ritual_essence", "essence" + i),
      );
      const before = s.player.energy;
      const out = e.dispatch({
        type: "ACTIVATE_RITUAL",
        ritualId: id,
        target: { x: 1, y: 2 },
      });
      expect(out.ok, JSON.stringify(out)).toBe(true);
      expect(e.state.player.energy).toBe(before - r.energyCost);
      expect(e.state.player.altar).toHaveLength(0);
      expect(e.state.player.discard).toHaveLength(r.pieces.length);
      expect(
        e.state.ritualInvocations?.[0]?.materials.map((c) => c.uid),
      ).toEqual(r.pieces.map((_, i) => "essence" + i));
      expect(
        e.state.units.find((u) => u.ritualInvocationId)?.summon,
      ).toBeTruthy();
    },
  );
  it("Essence has no independent activation, and altar accepts repeated physical Essences", () => {
    const e = setup("ritual_essence"),
      s = mutable(e);
    s.player.hand.push(copy("ritual_essence", "second"));
    expect(cast(e).ok).toBe(false);
    expect(
      e.dispatch({ type: "COMMIT_RITUAL_PIECE", cardUid: "spell" }).ok,
    ).toBe(true);
    expect(
      e.dispatch({ type: "COMMIT_RITUAL_PIECE", cardUid: "second" }).ok,
    ).toBe(true);
    expect(e.state.player.altar).toHaveLength(2);
  });
  it("vitality/fury count actual Ritual types once, ignore altar components and support, preserve positive bonuses", () => {
    const e = setup("ancestral_vitality"),
      u = summon(e),
      s = mutable(e);
    s.player.discard = [
      copy("resonance_tower", "r1"),
      copy("spectral_shadow", "r2"),
      copy("rune_stone", "material"),
      copy("rites_grimoire", "support"),
    ];
    expect(ritualGraveCount(s, e.content)).toBe(2);
    expect(cast(e, u).ok).toBe(true);
    let live = mutable(e).units.find((x) => x.id === u.id)!;
    expect(live.maxHp).toBe(u.maxHp + 2);
    expect(live.hp).toBe(u.hp + 2);
    setHand(e, ["ancestral_fury"]);
    expect(
      e.dispatch({
        type: "PLAY_CARD",
        cardUid: e.state.player.hand[0]!.uid,
        target: live.pos,
      }).ok,
    ).toBe(true);
    live = mutable(e).units.find((x) => x.id === u.id)!;
    expect(live.statuses.find((x) => x.id === "ANCESTRAL_FURY")?.power).toBe(2);
    expect(attackDamage(ctxFor(e), live, unit(e, "orc-1"), 3)).toBe(5);
    mutable(e).player.discard.push(copy("spectral_shadow", "later"));
    expect(live.statuses.find((x) => x.id === "ANCESTRAL_FURY")?.power).toBe(2);
    removeStatus(ctxFor(e), live, "ANCESTRAL_VITALITY", "CONSUMED");
    expect(live.maxHp).toBe(u.maxHp);
  });
  it.each([
    "ancestral_vitality",
    "ancestral_fury",
    "soul_usurpation",
    "soul_vessel",
  ])("%s refuses a normal summon without costs", (id) => {
    const e = setup(id),
      u = summon(e, false, id === "soul_usurpation" || id === "soul_vessel"),
      before = JSON.stringify(e.state);
    expect(cast(e, u).ok).toBe(false);
    expect(JSON.stringify(e.state)).toBe(before);
  });
  it.each([false, true])(
    "Return uses the invocation instance even after death=%s and closes the turn",
    (dead) => {
      const e = setup("ancestral_return"),
        s = mutable(e),
        u = summon(e);
      s.player.discard = [
        copy("ritual_essence", "used"),
        copy("rune_stone", "other"),
      ];
      recordRitualInvocation(
        ctxFor(e),
        "ancestral_shell",
        [copy("ritual_essence", "used")],
        [u.id],
      );
      if (dead) defeatUnit(ctxFor(e), u);
      const h = returnableInvocations(s).at(-1)!;
      expect(cast(e).ok).toBe(true);
      const beforeRound = e.state.round;
      const out = pick(e, h.id);
      expect(out.ok).toBe(true);
      expect(out.events.filter((x) => x.type === "DECK_SHUFFLED")).toHaveLength(
        1,
      );
      expect(out.events.some((x) => x.type === "CARD_DRAWN")).toBe(true);
      expect(out.events.some((x) => x.type === "TURN_ENDED")).toBe(true);
      expect(e.state.round).toBeGreaterThan(beforeRound);
      expect(e.state.player.discard.some((x) => x.uid === "other")).toBe(true);
    },
  );
  it("Return cannot recover materials associated with a later invocation or removed from the grave", () => {
    const e = setup(),
      s = mutable(e);
    s.player.discard = [copy("rune_stone", "physical")];
    const one = recordRitualInvocation(
        ctxFor(e),
        "ancestral_shell",
        [copy("rune_stone", "physical")],
        [],
      )!,
      two = recordRitualInvocation(
        ctxFor(e),
        "ancestral_shell",
        [copy("rune_stone", "physical")],
        [],
      )!;
    expect(returnableInvocations(s).map((x) => x.id)).toEqual([two.id]);
    expect(returnableInvocations(s)).not.toContainEqual(one);
    s.player.hand.push(s.player.discard.shift()!);
    expect(returnableInvocations(s)).toHaveLength(0);
  });
  it("temporary control reserves capacity and returns after five complete future owner turns", () => {
    const e = setup("soul_usurpation"),
      u = summon(e, true, true);
    expect(cast(e, u).ok).toBe(true);
    const live = mutable(e).units.find((x) => x.id === u.id)!;
    expect(live.summon!.ownerId).toBe(e.state.player.heroId);
    expect(summonUsage(e.state, "orc-1")).toBe(u.summon!.capacityCost);
    endFactionTurn(ctxFor(e), "PLAYER");
    expect(live.temporarySoulControl?.turnsLeft).toBe(5);
    for (let i = 0; i < 5; i++) {
      mutable(e).round++;
      startFactionTurn(ctxFor(e), "PLAYER");
      endFactionTurn(ctxFor(e), "PLAYER");
    }
    expect(live.summon!.ownerId).toBe("orc-1");
    expect(live.temporarySoulControl).toBeUndefined();
  });
  it("permanent poison affects the current summons only, ticks once per turn and cleanses", () => {
    const e = setup("ancient_blood_curse"),
      ally = summon(e, false),
      enemy = summon(e, false, true);
    expect(cast(e).ok).toBe(true);
    const s = mutable(e),
      a = s.units.find((x) => x.id === ally.id)!,
      b = s.units.find((x) => x.id === enemy.id)!;
    expect(a.statuses.find((x) => x.id === "POISONED")?.permanent).toBe(true);
    const hp = a.hp;
    tickStatuses(ctxFor(e), a, "TURN_START");
    decrementStatuses(ctxFor(e), a);
    expect(a.hp).toBe(hp - 1);
    expect(a.statuses.some((x) => x.id === "POISONED")).toBe(true);
    expect(b.statuses.some((x) => x.id === "POISONED")).toBe(true);
    const late = spawnSummon(ctxFor(e), unit(e, "orc-1"), "chicken", {
      x: 5,
      y: 1,
    })!;
    expect(late.statuses).toEqual([]);
    removeStatus(ctxFor(e), a, "POISONED", "CLEANSED");
    expect(a.statuses).toEqual([]);
  });
  it("vessel is a physical8HP immobile artifact; drains once per owner start and explodes at most5", () => {
    const e = setup("soul_vessel"),
      enemy = summon(e, true, true);
    expect(cast(e, enemy).ok).toBe(true);
    expect(pick(e, e.state.player.pendingCardChoice!.options[0]!.uid).ok).toBe(
      true,
    );
    const s = mutable(e),
      v = s.units.find((u) => u.soulVessel)!;
    expect([v.hp, v.moveRange, v.summon!.capacityCost]).toEqual([8, 0, 0]);
    const t = s.units.find((u) => u.id === enemy.id)!;
    t.hp = t.maxHp = 20;
    for (let i = 0; i < 8; i++) {
      mutable(e).round++;
      startFactionTurn(ctxFor(e), "PLAYER");
    }
    expect(t.hp).toBe(12);
    expect(v.soulVessel!.energy).toBe(8);
    v.pos = { x: 3, y: 2 };
    t.pos = { x: 4, y: 2 };
    const own = unit(e, s.player.heroId);
    own.pos = { x: 3, y: 1 };
    const old = [own.hp, t.hp];
    const ev: import("../src/game").GameEvent[] = [];
    dealDamage(ctxFor(e, ev), v, 100, own.id, "ARCANE");
    expect(own.hp).toBe(old[0]! - 5);
    expect(t.hp).toBe(old[1]! - 5);
    expect(
      ev.filter((x) => x.type === "ANCESTRAL_TRIGGER" && x.kind === "EXPLODE"),
    ).toHaveLength(1);
  });
  it.each([false, true])(
    "Anubis immediate and repeated payments, secret=%s; energy paid once",
    (secret) => {
      const e = setup("anubis_pact"),
        s = mutable(e);
      s.player.deck = [
        copy("ritual_essence", "one"),
        copy("rune_stone", "two"),
      ];
      if (secret)
        s.player.hand.push(copy("judgment_blessing", "SECRET_BLESSING_UID"));
      const hero = unit(e, s.player.heroId);
      hero.hp = 10;
      expect(cast(e).ok).toBe(true);
      expect(e.state.player.energy).toBe(18);
      expect(e.state.player.hand.some((c) => c.uid === "spell")).toBe(true);
      expect(pick(e, "PAY").ok).toBe(true);
      const out = pick(e, "one");
      expect(out.ok).toBe(true);
      expect(unit(e, s.player.heroId).hp).toBe(secret ? 11 : 9);
      expect(e.state.player.anubisPact).toBeTruthy();
      expect(e.state.player.energy).toBe(18);
      const snapshot = GameEngine.fromSnapshot(
        structuredClone(mutable(e)),
        e.content,
        e.scenario,
      );
      expect(pick(snapshot, "one").ok).toBe(false);
    },
  );
  it("Anubis refusal, empty deck and departure terminate the pact without free healing", () => {
    const e = setup("anubis_pact"),
      s = mutable(e);
    s.player.deck = [copy("ritual_essence")];
    cast(e);
    expect(pick(e, null).ok).toBe(true);
    expect(e.state.player.anubisPact).toBeUndefined();
    expect(e.state.player.discard.some((c) => c.cardId === "anubis_pact")).toBe(
      true,
    );
    const no = setup("anubis_pact");
    mutable(no).player.hand.push(copy("judgment_blessing"));
    mutable(no).player.deck = [copy("barrier")];
    const hp = unit(no, no.state.player.heroId).hp;
    expect(cast(no).ok).toBe(false);
    expect(unit(no, no.state.player.heroId).hp).toBe(hp);
  });
  it("Blessing purifies removable negatives, leaves positives, removes hand curse, grants2 shield", () => {
    const e = setup("judgment_blessing"),
      s = mutable(e),
      u = summon(e);
    u.statuses = [
      { id: "POISONED", turnsLeft: 1, permanent: true },
      { id: "ANCESTRAL_FURY", turnsLeft: 1, power: 2 },
    ];
    s.player.hand.push({
      ...copy("barrier", "cursed"),
      twistedCurse: { sourceHeroId: "enemy" },
    } as unknown as (typeof s.player.hand)[number]);
    expect(cast(e).ok).toBe(true);
    const live = e.state.units.find((x) => x.id === u.id)!;
    expect(live.statuses.map((x) => x.id)).toEqual(["ANCESTRAL_FURY"]);
    expect(unit(e, s.player.heroId).shield).toBe(2);
    expect(e.state.player.hand[0]!.twistedCurse).toBeUndefined();
    expect(
      e.state.player.discard.some((c) => c.cardId === "judgment_blessing"),
    ).toBe(true);
  });
});
