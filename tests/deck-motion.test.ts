import { describe, it, expect } from "vitest";
import { makeEngine } from "./helpers";
import type { GameEvent, GameState } from "../src/game";
import {
  classifyDraws,
  DrawRitualMachine,
} from "../src/presentation/cards/drawRitual";
import { resolveCardChoice } from "../src/game/domain/cards/card-choice";
import { recoverRandomToDeck } from "../src/game/domain/cards/recovery";
import { duelEvents } from "../src/game/pvp/duel";
import { teamEvents } from "../src/game/team/team-battle";
import { opponentHandMotions } from "../src/presentation/battle/opponentHandMotion";
import { teamFixture, HERO } from "./team-battle.fixtures";
const fixture = () => {
  const e = makeEngine(),
    events: GameEvent[] = [];
  return {
    e,
    events,
    ctx: {
      state: e.state,
      content: e.content,
      emit: (event: GameEvent) => events.push(event),
    },
  };
};
const transfer = (
  ownerId: string,
  uid = "chosen",
  to: "HAND" | "DISCARD" | "FIELD" | "DECK" = "HAND",
): GameEvent => ({
  type: "CARD_TRANSFERRED",
  ownerId,
  cardUid: uid,
  cardId: "fireball",
  from: "DECK",
  to,
});
function observation(events: GameEvent[]) {
  const e = makeEngine(),
    previous: GameState = structuredClone(e.state),
    state = structuredClone(previous);
  previous.player.hand = [];
  state.player.hand = [
    { uid: "a", cardId: "fireball" },
    { uid: "b", cardId: "fireball" },
  ];
  return {
    events,
    state,
    previous,
    content: e.content,
    live: true,
    revision: "local:2",
  };
}
describe("authoritative deck facts", () => {
  it("return-to-deck emits extraction then exactly one actual shuffle", () => {
    const { e, ctx, events } = fixture(),
      card = e.state.player.hand[0]!;
    e.state.player.pendingCardChoice = {
      kind: "RETURN_HAND_CARD",
      sourceCardId: "x",
      options: [{ uid: card.uid }],
      allowKeep: false,
    };
    expect(resolveCardChoice(ctx, card.uid).ok).toBe(true);
    expect(events.map((e) => e.type)).toEqual([
      "CARD_TRANSFERRED",
      "DECK_SHUFFLED",
    ]);
    expect(e.state.player.deck.some((c) => c.uid === card.uid)).toBe(true);
  });
  it("several recovered cards precede one shuffle; no result never shuffles", () => {
    const { e, ctx, events } = fixture();
    e.state.player.discard = [
      { uid: "r1", cardId: "fireball" },
      { uid: "r2", cardId: "fireball" },
    ];
    expect(recoverRandomToDeck(ctx, 3)).toBe(2);
    expect(events.map((e) => e.type)).toEqual([
      "CARD_TRANSFERRED",
      "CARD_TRANSFERRED",
      "DECK_SHUFFLED",
    ]);
    events.length = 0;
    expect(recoverRandomToDeck(ctx, 3)).toBe(0);
    expect(events).toEqual([]);
  });
  it("bottom selection never shuffles and cancellation emits no movement", () => {
    const { e, ctx, events } = fixture(),
      card = e.state.player.deck[0]!;
    e.state.player.pendingCardChoice = {
      kind: "BOTTOM_TOP_CARD",
      sourceCardId: "x",
      options: [{ uid: card.uid }],
      allowKeep: true,
    };
    expect(resolveCardChoice(ctx, null).ok).toBe(true);
    expect(events).toEqual([]);
    e.state.player.pendingCardChoice = {
      kind: "BOTTOM_TOP_CARD",
      sourceCardId: "x",
      options: [{ uid: card.uid }],
      allowKeep: true,
    };
    expect(resolveCardChoice(ctx, card.uid).ok).toBe(true);
    expect(events.map((e) => e.type)).toEqual(["CARD_TRANSFERRED"]);
  });
});
describe("private multiplayer wire and visual FIFO", () => {
  it("both seats see activity, but the rival never receives the searched identity", () => {
    const { e } = fixture();
    const state: GameState = {
      ...structuredClone(e.state),
      duel: {
        champions: ["a", "b"],
        active: 0,
        other: structuredClone(e.state.player),
        turns: 0,
      },
    };
    const raw = [
      transfer("a"),
      { type: "DECK_SHUFFLED", ownerId: "a" },
    ] as GameEvent[];
    expect(duelEvents(state, 0, raw)[0]).toMatchObject({
      cardUid: "chosen",
      cardId: "fireball",
    });
    const rival = duelEvents(state, 1, raw);
    expect(rival[0]).toEqual({
      type: "CARD_TRANSFERRED",
      ownerId: "a",
      from: "DECK",
      to: "HAND",
    });
    expect(JSON.stringify(rival)).not.toMatch(/chosen|fireball/);
    expect(rival[1]).toEqual(raw[1]);
  });
  it("2v2 uses the same redaction while preserving public discard destinations", () => {
    const s = teamFixture(),
      raw = [transfer(HERO[0])];
    expect(teamEvents(s, 0, raw)[0]).toMatchObject({ cardId: "fireball" });
    expect(teamEvents(s, 1, raw)[0]).not.toHaveProperty("cardId");
    expect(
      teamEvents(s, 1, [transfer(HERO[0], "x", "DISCARD")])[0],
    ).toHaveProperty("cardId", "fireball");
  });
  it("one and several transfers have one following shuffle only when emitted", () => {
    const o = observation([]),
      owner = o.state.player.heroId;
    o.events = [
      transfer(owner, "a"),
      transfer(owner, "b"),
      { type: "DECK_SHUFFLED", ownerId: owner },
    ];
    const before = JSON.stringify(o),
      tickets = classifyDraws(o);
    expect(tickets.map((t) => t.kind ?? "hand")).toEqual([
      "hand",
      "hand",
      "shuffle",
    ]);
    expect(tickets.slice(0, 2).map((t) => t.uid)).toEqual(["a", "b"]);
    expect(JSON.stringify(o)).toBe(before);
    o.events = [transfer(owner, "a")];
    expect(classifyDraws(o)).toHaveLength(1);
    expect(classifyDraws({ ...o, events: [] })).toEqual([]);
  });
  it("non-hand public destinations and hidden opponent extraction keep causal order", () => {
    const o = observation([]);
    o.events = [
      transfer("rival", "grave", "DISCARD"),
      { type: "CARD_TRANSFERRED", ownerId: "rival", from: "DECK", to: "HAND" },
      { type: "DECK_SHUFFLED", ownerId: "rival" },
      transfer("rival", "field", "FIELD"),
    ];
    const t = classifyDraws(o);
    expect(t.map((t) => t.kind)).toEqual([
      "transfer",
      "transfer",
      "shuffle",
      "transfer",
    ]);
    expect(t[1]).toMatchObject({ hidden: true, cardId: "" });
  });
  it("deduplicates retransmission, preserves consecutive operations and drops reconnect history", () => {
    const o = observation([{ type: "DECK_SHUFFLED", ownerId: "rival" }]),
      m = new DrawRitualMachine(),
      a = classifyDraws(o);
    m.enqueue(a);
    m.enqueue(a);
    m.enqueue(classifyDraws({ ...o, revision: "local:3" }));
    expect(m.getSnapshot().queue).toHaveLength(2);
    m.finishMotion(a[0]!.key);
    expect(m.getSnapshot().current?.key).toContain("local:3");
    m.finishMotion(m.getSnapshot().current!.key);
    expect(m.getSnapshot().phase).toBe("idle");
    expect(classifyDraws({ ...o, live: false })).toEqual([]);
    expect(classifyDraws({ ...o, previous: null })).toEqual([]);
  });
});

it("existing opponent draw flight does not duplicate explicit search or deck return", () => {
  expect(
    opponentHandMotions(
      5,
      5,
      [
        {
          type: "CARD_PLAYED",
          casterId: "r",
          cardId: "winter_call",
        } as GameEvent,
        transfer("r"),
      ],
      "r",
    ),
  ).toEqual(["play"]);
  expect(
    opponentHandMotions(
      5,
      4,
      [{ type: "CARD_TRANSFERRED", ownerId: "r", from: "HAND", to: "DECK" }],
      "r",
    ),
  ).toEqual([]);
});

it("rival instance UIDs never hide or suppress a same-UID card in the own hand", () => {
  const o = observation([]);
  o.previous.phase = "ENEMY";
  o.state.phase = "PLAYER";
  o.state.round = 2;
  o.events = [
    transfer("rival", "a", "DISCARD"),
    { type: "TURN_STARTED", faction: "PLAYER", round: 2 },
    { type: "CARD_DRAWN", cardUid: "a", cardId: "fireball" },
  ];
  const tickets = classifyDraws(o);
  expect(tickets).toHaveLength(2);
  expect(tickets[0]!.uid).not.toBe("a");
  expect(tickets[1]!.uid).toBe("a");
});
