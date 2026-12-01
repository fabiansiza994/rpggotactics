import { describe, it, expect } from "vitest";
import {
  GameEngine,
  DEFAULT_CONTENT,
  createProfile,
  createRun,
  ASCENT_CAMPAIGN,
  type GameEvent,
} from "../src/game";
import { ctxFor, makeEngine, mutable, p, setHand, unit } from "./helpers";
import {
  applyStatus,
  removeStatus,
} from "../src/game/domain/statuses/status-rules";
import { startFactionTurn } from "../src/game/domain/turn/turn-flow";
import { pulseThunderIncarnation } from "../src/game/domain/combat/thunder-incarnation";
import { arcanePower } from "../src/game/domain/combat/arcane-power";
import { storyBattle, STORY_CONTENT } from "../src/game/run/story-rules";
import {
  CONTENT_RELEASE,
  supportsRoomRelease,
} from "../src/game/pvp/content-release";
import { IncarnationTrail } from "../src/presentation/pixi/IncarnationTrail";
import { compileTimeline } from "../src/presentation/vfx/spellTimeline";
const setup = () => {
  const e = makeEngine({
    hero: { heroId: "mage", pos: p(1, 2) },
    enemies: [
      { id: "orc", enemyId: "orc_warrior", pos: p(3, 2) },
      { id: "far", enemyId: "orc_warrior", pos: p(4, 2) },
      { id: "diagonal", enemyId: "orc_warrior", pos: p(2, 3) },
    ],
  });
  mutable(e).player.energy = 30;
  for (const u of mutable(e).units) {
    u.armor = 0;
    u.shield = 0;
    u.hp = u.maxHp = 100;
  }
  return e;
};
const cast = (
  e: GameEngine,
  id: string,
  target: ReturnType<typeof p> | null = null,
) => {
  const [u] = setHand(e, [id]);
  const r = e.dispatch({ type: "PLAY_CARD", cardUid: u!, target });
  expect(r.ok).toBe(true);
  return r.events;
};
const incarnation = (e: GameEngine) =>
  applyStatus(ctxFor(e), unit(e, e.heroId), "THUNDER_INCARNATION", 3, e.heroId);
describe("Incarnation2 authoritative rules", () => {
  it("preserves cost, copies, duration and existing economy traits", () => {
    const c = DEFAULT_CONTENT.cards.thunder_incarnation!;
    expect(c.cost).toBe(4);
    expect(c.maxCopies).toBe(3);
    expect(c.effects).toContainEqual({
      type: "APPLY_STATUS",
      status: "THUNDER_INCARNATION",
      duration: 3,
      to: "CASTER",
    });
    expect(DEFAULT_CONTENT.statuses.THUNDER_INCARNATION).toMatchObject({
      stacking: "IGNORE",
      ownerStartLifetime: true,
      thunderEconomy: true,
    });
  });
  it("adds exactly2 to a Thunder attack, never to Fire", () => {
    for (const id of ["thunder_discharge", "fireball"]) {
      const a = setup(),
        b = setup();
      incarnation(b);
      cast(a, id, p(3, 2));
      cast(b, id, p(3, 2));
      expect(unit(a, "orc").hp - unit(b, "orc").hp).toBe(
        id === "thunder_discharge" ? 2 : 0,
      );
    }
  });
  it("non-stacking blessing is included in available Power and the+5 attack cap", () => {
    const e = setup();
    incarnation(e);
    incarnation(e);
    expect(
      unit(e, e.heroId).statuses.filter((s) => s.id === "THUNDER_INCARNATION"),
    ).toHaveLength(1);
    expect(arcanePower(e.state, e.content, unit(e, e.heroId))).toBe(2);
    applyStatus(ctxFor(e), unit(e, e.heroId), "OVERCHARGED", 2, e.heroId);
    applyStatus(ctxFor(e), unit(e, e.heroId), "STORM_AVATAR", 2, e.heroId);
    applyStatus(ctxFor(e), unit(e, e.heroId), "ELECTRIC_FRENZY", 2, e.heroId);
    expect(arcanePower(e.state, e.content, unit(e, e.heroId))).toBe(5);
    const normal = setup();
    const n = cast(normal, "thunder_discharge", p(3, 2)),
      buffed = cast(e, "thunder_discharge", p(3, 2));
    const amount = (es: GameEvent[]) =>
      es
        .filter((x) => x.type === "UNIT_DAMAGED" && x.unitId === "orc")
        .reduce((n, x) => n + (x.type === "UNIT_DAMAGED" ? x.rawAmount : 0), 0);
    expect(amount(buffed) - amount(n)).toBeLessThanOrEqual(5);
  });
  it("pulse uses Manhattan2, excludes allies/source, and is fixed1 despite high Power", () => {
    const e = setup();
    incarnation(e);
    applyStatus(ctxFor(e), unit(e, e.heroId), "OVERCHARGED", 2, e.heroId);
    unit(e, "far").faction = "PLAYER";
    unit(e, "far").pos = p(1, 1);
    const events: GameEvent[] = [];
    pulseThunderIncarnation(ctxFor(e, events), "PLAYER");
    expect(unit(e, "orc").hp).toBe(99);
    expect(unit(e, "diagonal").hp).toBe(99);
    expect(unit(e, "far").hp).toBe(100);
    expect(unit(e, e.heroId).hp).toBe(100);
    expect(events.filter((e) => e.type === "THUNDER_PROXIMITY")).toHaveLength(
      1,
    );
    expect(
      events
        .filter((e) => e.type === "UNIT_DAMAGED")
        .map((e) => (e.type === "UNIT_DAMAGED" ? e.rawAmount : 0)),
    ).toEqual([1, 1]);
  });
  it("outside radius takes no damage; armor and shield mitigate using ordinary authoritative damage", () => {
    const e = setup();
    incarnation(e);
    unit(e, "orc").armor = 1;
    unit(e, "diagonal").shield = 1;
    pulseThunderIncarnation(ctxFor(e), "PLAYER");
    expect(unit(e, "far").hp).toBe(100);
    expect(unit(e, "orc").hp).toBe(100);
    expect(unit(e, "diagonal").hp).toBe(100);
    expect(unit(e, "diagonal").shield).toBe(0);
  });
  it("owner-start expiry occurs before pulse; no pulse on rival turn, after removal or death", () => {
    const e = setup();
    incarnation(e);
    startFactionTurn(ctxFor(e), "ENEMY");
    expect(unit(e, "orc").hp).toBe(100);
    startFactionTurn(ctxFor(e), "PLAYER");
    expect(unit(e, "orc").hp).toBe(99);
    startFactionTurn(ctxFor(e), "PLAYER");
    expect(unit(e, "orc").hp).toBe(98);
    startFactionTurn(ctxFor(e), "PLAYER");
    expect(unit(e, "orc").hp).toBe(98);
    expect(
      unit(e, e.heroId).statuses.some((s) => s.id === "THUNDER_INCARNATION"),
    ).toBe(false);
    incarnation(e);
    removeStatus(
      ctxFor(e),
      unit(e, e.heroId),
      "THUNDER_INCARNATION",
      "CLEANSED",
    );
    pulseThunderIncarnation(ctxFor(e), "PLAYER");
    expect(unit(e, "orc").hp).toBe(98);
    incarnation(e);
    unit(e, e.heroId).hp = 0;
    pulseThunderIncarnation(ctxFor(e), "PLAYER");
    expect(unit(e, "orc").hp).toBe(98);
  });
  it("previous online snapshot keeps its old behavior and card description", () => {
    const e = setup();
    const state = {
      ...structuredClone(e.state),
      thunderIncarnationRules: undefined,
    };
    const old = GameEngine.fromSnapshot(state, e.content, e.scenario);
    incarnation(old);
    expect(arcanePower(old.state, old.content, unit(old, old.heroId))).toBe(0);
    const before = unit(old, "orc").hp;
    pulseThunderIncarnation(ctxFor(old), "PLAYER");
    expect(unit(old, "orc").hp).toBe(before);
    expect(old.content.cards.thunder_incarnation!.rulesText).not.toContain(
      "Bendición",
    );
    expect(supportsRoomRelease(CONTENT_RELEASE, "arcane-power-1")).toBe(true);
    expect(supportsRoomRelease("arcane-power-1", CONTENT_RELEASE)).toBe(false);
  });
  it("Power Story is frozen at production and new Story uses isolated rule2", () => {
    const profile = createProfile(STORY_CONTENT),
      run = createRun(ASCENT_CAMPAIGN, STORY_CONTENT, 71, "mage");
    const old = storyBattle("arcane-power-1", profile, run, 71),
      fresh = storyBattle("thunder-incarnation-2", profile, run, 71);
    expect(old.state.arcanePowerRules).toBe(1);
    expect(old.state.thunderIncarnationRules).toBeUndefined();
    expect(old.content.cards.thunder_incarnation!.rulesText).not.toContain(
      "Bendición",
    );
    expect(fresh.state.thunderIncarnationRules).toBe(2);
  });
});
it("movement trail is bounded, follows rendered positions, fades and clears on removal", () => {
  const v = new IncarnationTrail();
  v.sync(true);
  for (let i = 0; i < 30; i++) v.tick(50, false, true, i * 5, 0);
  expect(v.snapshot.samples).toBeLessThanOrEqual(10);
  for (let i = 0; i < 12; i++) v.tick(50, false, false, 145, 0);
  expect(v.snapshot.samples).toBe(0);
  expect(v.eventMode).toBe("none");
  v.sync(false);
  expect(v.snapshot.active).toBe(false);
  v.destroy();
});

it("proximity arcs land at the same timeline instant as the HP reduction", () => {
  const e = setup();
  incarnation(e);
  const events: GameEvent[] = [];
  pulseThunderIncarnation(ctxFor(e, events), "PLAYER");
  const timeline = compileTimeline(events, () => "", false);
  const pulse = timeline.cues.find(
      (c) => c.event.type === "THUNDER_PROXIMITY" && c.kind === "event",
    )!,
    damage = timeline.cues.find((c) => c.event.type === "UNIT_DAMAGED")!;
  expect(pulse.duration).toBe(250);expect(timeline.cues.find(c=>c.kind==='incarnationCharge')!.duration).toBe(180);
  expect(damage.at).toBe(pulse.at + pulse.duration);
});

it("readiness loads the existing thunder atlas before a passive pulse even without a played card", async () => {
  const { catalogEventRecipes } =
    await import("../src/presentation/vfx/catalogRecipes");
  const e = setup();
  incarnation(e);
  const events: GameEvent[] = [];
  pulseThunderIncarnation(ctxFor(e, events), "PLAYER");
  expect(
    catalogEventRecipes(events, (id) => e.content.cards[id]),
  ).toContainEqual(
    expect.objectContaining({ bank: "mage-elements", mageElement: "thunder" }),
  );
});
it("a dead or removed source cannot grant Blessing", () => {
  const e = setup();
  incarnation(e);
  const h = unit(e, e.heroId);
  mutable(e).units = mutable(e).units.filter((u) => u.id !== h.id);
  expect(arcanePower(e.state, e.content, h)).toBe(0);
});
it("an allied 2v2 champion does not activate this owners passive on its own turn", async () => {
  const { teamFixture, HERO } = await import("./team-battle.fixtures");
  const s = teamFixture();
  const h = s.units.find((u) => u.id === HERO[0])!,
    enemy = s.units.find((u) => u.id === HERO[1])!;
  h.pos = p(2, 2);
  enemy.pos = p(3, 2);
  enemy.armor = 0;
  enemy.hp = enemy.maxHp = 100;
  const events: GameEvent[] = [],
    ctx = {
      state: s,
      content: DEFAULT_CONTENT,
      emit: (e: GameEvent) => events.push(e),
    };
  applyStatus(ctx, h, "THUNDER_INCARNATION", 3, h.id);
  pulseThunderIncarnation(ctx, "PLAYER");
  expect(enemy.hp).toBe(99);
  s.player.heroId = HERO[2];
  pulseThunderIncarnation(ctx, "PLAYER");
  expect(enemy.hp).toBe(99);
});

it("does not change Inversión Arcana description",()=>{expect(DEFAULT_CONTENT.cards.arcane_inversion!.rulesText).not.toContain("Bendición");});
