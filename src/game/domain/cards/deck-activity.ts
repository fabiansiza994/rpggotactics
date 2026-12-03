import type { GameEvent } from "../events";
/** All identities are stripped before a private transfer crosses the seat boundary. */
export function publicDeckActivity(
  event: GameEvent,
  visibleOwners: { has(owner: string): boolean },
): GameEvent {
  if (
    event.type !== "CARD_TRANSFERRED" ||
    visibleOwners.has(event.ownerId) ||
    event.public === true ||
    event.to === "DISCARD" ||
    event.to === "FIELD"
  )
    return event;
  return {
    type: event.type,
    ownerId: event.ownerId,
    from: event.from,
    to: event.to,
  };
}
