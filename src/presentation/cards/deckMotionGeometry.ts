import type { Pos } from "../../game/domain/core/position";
let project: ((p: Pos) => Pos | null) | null = null;
export function bindDeckFieldProjection(next: (p: Pos) => Pos | null) {
  project = next;
  return () => {
    if (project === next) project = null;
  };
}
export function deckFieldPoint(p: Pos) {
  return project?.(p) ?? null;
}
