import type { GameContent, GameEvent, GameState } from "../../game";
export type DrawPhase =
  | "idle"
  | "waiting"
  | "presenting"
  | "ready"
  | "dragging"
  | "springBack"
  | "committing"
  | "reveal"
  | "flight"
  | "settled";
export type DrawMode = "interactive" | "automatic";
export interface DrawTicket {
  key: string;
  uid: string;
  cardId: string;
  interactive: boolean;
  kind?: "transfer" | "shuffle";
  ownerId?: string;
  sourceZone?: "DECK" | "HAND" | "DISCARD";
  destination?: "DECK" | "HAND" | "DISCARD" | "FIELD";
  hidden?: boolean;
  target?: { x: number; y: number };
}
export interface DrawObservation {
  events: readonly GameEvent[];
  state: Readonly<GameState>;
  previous?: Readonly<GameState> | null;
  content: GameContent;
  online?: boolean;
  live?: boolean;
  revision: string;
}
/** Only already-owned, authoritative hand cards can become visual tickets. */
function classifyOrdinaryDraws(o: DrawObservation): DrawTicket[] {
  const { events, state, previous } = o;
  if (
    !previous ||
    o.live === false ||
    state.outcome ||
    events.some((e) => e.type === "BATTLE_STARTED")
  )
    return [];
  const ownTurn =
    state.phase === "PLAYER" &&
    events.some(
      (e) =>
        e.type === "TURN_STARTED" &&
        (o.online
          ? previous.phase !== "PLAYER" || state.round !== previous.round
          : e.faction === "PLAYER"),
    );
  const winterSearch = events.some(
    (e) =>
      e.type === "CARD_PLAYED" &&
      e.cardId === "winter_call" &&
      e.casterId === state.player.heroId,
  );
  const drawSpell = events.some(
    (e) =>
      e.type === "CARD_PLAYED" &&
      o.content.cards[e.cardId]?.effects.some(
        (effect) => effect.type === "DRAW",
      ),
  );
  if (!ownTurn && !drawSpell && !winterSearch) return [];
  const old = new Set(previous.player.hand.map((c) => c.uid));
  const drawn = new Set(
    events.filter((e) => e.type === "CARD_DRAWN").map((e) => e.cardUid),
  );
  const candidates = state.player.hand.filter(
    (c) =>
      (!o.online || !old.has(c.uid)) &&
      (!winterSearch || drawn.has(c.uid)) &&
      (!c.unavailableThisTurn || (winterSearch && drawn.has(c.uid))) &&
      o.content.cards[c.cardId] &&
      (o.online || drawn.has(c.uid)),
  );
  return candidates.map((c, i) => ({
    key: `${o.revision}:${c.uid}`,
    uid: c.uid,
    cardId: c.cardId,
    interactive: !winterSearch && ownTurn && i === 0 && candidates.length === 1,
    ...(winterSearch ? { sourceZone: "DECK" as const } : {}),
  }));
}
/** Causal FIFO from authoritative transfers only. A search never implies a shuffle. */
export function classifyDraws(o: DrawObservation): DrawTicket[] {
  if (
    !o.previous ||
    o.live === false ||
    o.state.outcome ||
    o.events.some((e) => e.type === "BATTLE_STARTED")
  )
    return [];
  const tickets: DrawTicket[] = [],
    transferred = new Set<string>();
  for (const [i, e] of o.events.entries()) {
    if (e.type === "DECK_SHUFFLED") {
      tickets.push({
        key: `${o.revision}:shuffle:${i}`,
        uid: "",
        cardId: "",
        interactive: false,
        kind: "shuffle",
        ownerId: e.ownerId,
      });
      continue;
    }
    if (e.type !== "CARD_TRANSFERRED") continue;
    if (e.cardUid && e.ownerId === o.state.player.heroId)
      transferred.add(e.cardUid);
    const own = e.ownerId === o.state.player.heroId;
    const hand =
      own &&
      e.to === "HAND" &&
      o.state.player.hand.some(
        (c) => c.uid === e.cardUid && c.cardId === e.cardId,
      );
    tickets.push({
      key: `${o.revision}:transfer:${i}`,
      uid: own ? (e.cardUid ?? `hidden:${i}`) : `zone:${e.ownerId}:${i}`,
      cardId: e.cardId ?? "",
      interactive: false,
      ...(!hand ? { kind: "transfer" as const } : {}),
      ownerId: e.ownerId,
      sourceZone: e.from,
      destination: e.to,
      hidden: !e.cardId,
      ...(e.target ? { target: e.target } : {}),
    });
  }
  return [
    ...tickets,
    ...classifyOrdinaryDraws(o).filter((t) => !transferred.has(t.uid)),
  ];
}
export interface DrawVisual {
  phase: DrawPhase;
  queue: readonly DrawTicket[];
  current: DrawTicket | null;
}
const empty: DrawVisual = { phase: "idle", queue: [], current: null };
/** Bounded presentation FIFO; no timers, DOM, cards, RNG, commands or authoritative writes. */
export class DrawRitualMachine {
  private value: DrawVisual = empty;
  private seen = new Set<string>();
  private listeners = new Set<() => void>();
  getSnapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(next: DrawVisual) {
    this.value = next;
    for (const l of this.listeners) l();
  }
  enqueue(tickets: readonly DrawTicket[]) {
    const added = tickets.filter((t) => {
      if (this.seen.has(t.key)) return false;
      this.seen.add(t.key);
      return true;
    });
    while (this.seen.size > 512)
      this.seen.delete(this.seen.values().next().value!);
    if (!added.length) return;
    const queue = [...this.value.queue, ...added].slice(0, 64);
    this.update({
      phase: this.value.current ? this.value.phase : "waiting",
      queue,
      current: this.value.current ?? queue[0] ?? null,
    });
  }
  phase(phase: DrawPhase) {
    const allowed: Partial<Record<DrawPhase, DrawPhase[]>> = {
      waiting: ["presenting"],
      presenting: ["ready", "committing"],
      ready: ["dragging", "committing"],
      dragging: ["springBack", "committing"],
      springBack: ["ready"],
      committing: ["reveal"],
      reveal: ["flight"],
      flight: ["settled"],
    };
    if (this.value.current && allowed[this.value.phase]?.includes(phase))
      this.update({ ...this.value, phase });
  }
  settle(key: string) {
    if (this.value.current?.key !== key || this.value.phase !== "settled")
      return;
    const queue = this.value.queue.slice(1);
    this.update(
      queue.length ? { phase: "waiting", queue, current: queue[0]! } : empty,
    );
  }
  finishMotion(key: string) {
    if (this.value.current?.key !== key || !this.value.current.kind) return;
    const queue = this.value.queue.slice(1);
    this.update(
      queue.length ? { phase: "waiting", queue, current: queue[0]! } : empty,
    );
  }
  complete() {
    if (this.value.current || this.value.queue.length) this.update(empty);
  }
  reset() {
    this.seen.clear();
    this.complete();
  }
}
export const drawRitual = new DrawRitualMachine();
export function drawGesture(
  dy: number,
  elapsed: number,
  distance: number,
): boolean {
  return (
    dy >= Math.max(60, distance * 0.35) ||
    (dy >= 35 && dy / Math.max(1, elapsed) > 0.65)
  );
}
/** Tap or predominantly downward gesture, never an upward/sideways drag mistaken for a tap. */
export function drawPointerCommits(
  dx: number,
  dy: number,
  moved: number,
  elapsed: number,
  distance: number,
): boolean {
  return (
    moved < 8 ||
    (Math.abs(dx) <= Math.max(0, dy) && drawGesture(dy, elapsed, distance))
  );
}
