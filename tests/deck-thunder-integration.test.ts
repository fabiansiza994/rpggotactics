import { describe, it, expect } from "vitest";
import {
  createDuel,
  applyDuel,
  duelView,
  duelEvents,
} from "../src/game/pvp/duel";
import { DEFAULT_CONTENT } from "../src/game/data";
import type { GameEvent } from "../src/game";
import {
  classifyDraws,
  DrawRitualMachine,
} from "../src/presentation/cards/drawRitual";
import { compileTimeline } from "../src/presentation/vfx/spellTimeline";
import {
  supportsRoomRelease,
  CONTENT_RELEASE,
} from "../src/game/pvp/content-release";
function fixture() {
  const load = { heroId: "mage", cards: [{ cardId: "fireball", count: 40 }] };
  let s = createDuel([load, load], 1, "DUEL", "classic", DEFAULT_CONTENT);
  for (let seed = 2; s.duel!.active !== 0; seed++)
    s = createDuel([load, load], seed, "DUEL", "classic", DEFAULT_CONTENT);
  s.player.energy = s.player.maxEnergy = 30;
  s.player.hand = [
    { uid: "inc", cardId: "thunder_incarnation" },
    { uid: "search", cardId: "winter_call" },
    { uid: "bolt", cardId: "thunder_discharge" },
  ];
  s.player.deck = [
    { uid: "private-world", cardId: "absolute_zero" },
    ...s.player.deck,
  ];
  const a = s.units.find((u) => u.id === s.player.heroId)!,
    b = s.units.find((u) => u.id === s.duel!.other.heroId)!;
  a.pos = { x: 2, y: 2 };
  b.pos = { x: 4, y: 2 };
  for (const u of [a, b]) {
    u.hp = u.maxHp = 50;
    u.armor = u.shield = 0;
  }
  return s;
}
function sequence() {
  let s = fixture();
  s = applyDuel(
    s,
    { type: "PLAY_CARD", cardUid: "inc", target: null },
    DEFAULT_CONTENT,
  ).state;
  const previous = structuredClone(s),
    r = applyDuel(
      s,
      { type: "PLAY_CARD", cardUid: "search", target: null },
      DEFAULT_CONTENT,
    );
  return { previous, ...r };
}
describe("joint deck, graveyard and Incarnation delivery", () => {
  it("actual search under Incarnation preserves the public graveyard and private result in both seats", () => {
    const { state, events } = sequence();
    expect(events.filter((e) => e.type === "CARD_TRANSFERRED")).toHaveLength(1);
    expect(events.some((e) => e.type === "DECK_SHUFFLED")).toBe(false);
    expect(
      state.units
        .find((u) => u.id === state.player.heroId)!
        .statuses.some((s) => s.id === "THUNDER_INCARNATION"),
    ).toBe(true);
    for (const seat of [0, 1] as const) {
      const v = duelView(state, seat, DEFAULT_CONTENT);
      expect(
        v
          .publicDiscardZones!.find((z) => z.heroId === state.player.heroId)!
          .cards.map((c) => c.cardId),
      ).toEqual(expect.arrayContaining(["winter_call", "thunder_incarnation"]));
    }
    expect(
      duelEvents(state, 0, events).find((e) => e.type === "CARD_TRANSFERRED"),
    ).toHaveProperty("cardUid", "private-world");
    expect(JSON.stringify(duelEvents(state, 1, events))).not.toContain(
      "private-world",
    );
    expect(JSON.stringify(duelView(state, 1, DEFAULT_CONTENT))).not.toContain(
      "private-world",
    );
  });
  it("active extraction FIFO cannot delay authoritative turns, pulse or HP, and resumes deterministically", () => {
    const { state, events, previous } = sequence(),
      machine = new DrawRitualMachine();
    machine.enqueue(
      classifyDraws({
        state: duelView(state, 0, DEFAULT_CONTENT),
        previous: duelView(previous, 0, DEFAULT_CONTENT),
        events: duelEvents(state, 0, events),
        content: DEFAULT_CONTENT,
        revision: "ws:2",
        online: true,
        live: true,
      }),
    );
    expect(machine.getSnapshot().current).not.toBeNull();
    const s = applyDuel(state, { type: "END_TURN" }, DEFAULT_CONTENT).state;
    const snapshot = JSON.parse(JSON.stringify(s));
    const r = applyDuel(s, { type: "END_TURN" }, DEFAULT_CONTENT),
      recovered = applyDuel(snapshot, { type: "END_TURN" }, DEFAULT_CONTENT);
    expect(recovered).toEqual(r);
    expect(r.events.filter((e) => e.type === "THUNDER_PROXIMITY")).toHaveLength(
      1,
    );
    const enemy = r.state.units.find((u) => u.id === state.duel!.other.heroId)!;
    expect(enemy.hp).toBe(49);
    expect(machine.getSnapshot().current).not.toBeNull();
    machine.reset();
    expect(machine.getSnapshot().current).toBeNull();
  });
  it("mixed extraction, shuffle and damage preserve independent ordering without mutating outcomes", () => {
    const { state, previous, events } = sequence();
    const pulse: GameEvent = {
      type: "THUNDER_PROXIMITY",
      unitId: state.player.heroId,
      from: { x: 2, y: 2 },
      targets: [{ unitId: "enemy", pos: { x: 4, y: 2 } }],
    };
    const hit: GameEvent = {
      type: "UNIT_DAMAGED",
      unitId: "enemy",
      rawAmount: 1,
      sourceId: state.player.heroId,
      damageType: "ARCANE",
      pos: { x: 4, y: 2 },
      armorMitigated: 0,
      shieldAbsorbed: 0,
      hpLost: 1,
      hpAfter: 49,
    };
    const mixed: GameEvent[] = [
      ...events,
      { type: "DECK_SHUFFLED", ownerId: state.player.heroId },
      pulse,
      hit,
    ];
    const before = JSON.stringify({ state, mixed });
    const tickets = classifyDraws({
      state,
      previous,
      events: mixed,
      content: DEFAULT_CONTENT,
      revision: "ws:3",
      online: true,
      live: true,
    });
    expect(tickets.map((t) => t.kind ?? "hand")).toEqual(["hand", "shuffle"]);
    const timeline = compileTimeline(mixed, (id) => id, false),
      flight = timeline.cues.find(
        (c) => c.kind === "event" && c.event.type === "THUNDER_PROXIMITY",
      )!,
      damage = timeline.cues.find((c) => c.event === hit)!;
    expect(damage.at).toBe(flight.at + flight.duration);
    expect(JSON.stringify({ state, mixed })).toBe(before);
  });
  it("reconnect snapshots do not replay extraction or shuffling history", () => {
    const { state, previous, events } = sequence();
    for (const seat of [0, 1] as const) {
      const o = {
        state: duelView(state, seat, DEFAULT_CONTENT),
        previous: duelView(previous, seat, DEFAULT_CONTENT),
        events: duelEvents(state, seat, events),
        content: DEFAULT_CONTENT,
        revision: "snapshot",
        online: true,
      };
      expect(classifyDraws({ ...o, live: false })).toEqual([]);
      expect(classifyDraws({ ...o, previous: null, live: true })).toEqual([]);
    }
  });
  it("old clients cannot enter new rules; new clients resume existing Power rooms", () => {
    expect(supportsRoomRelease("arcane-power-1", CONTENT_RELEASE)).toBe(false);
    expect(supportsRoomRelease(CONTENT_RELEASE, "arcane-power-1")).toBe(true);
    const s = fixture();
    delete s.thunderIncarnationRules;
    const r = applyDuel(
      s,
      { type: "PLAY_CARD", cardUid: "inc", target: null },
      DEFAULT_CONTENT,
    );
    expect(r.state.thunderIncarnationRules).toBeUndefined();
  });
});
