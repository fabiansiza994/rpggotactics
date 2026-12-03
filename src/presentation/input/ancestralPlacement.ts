import type { GameState, Pos } from "../../game";
export function ancestralPlacementOptions(state: Readonly<GameState>) {
  const p = state.player.pendingCardChoice;
  return state.phase === "PLAYER" &&
    p?.kind === "ANCESTRAL" &&
    p.ancestralStage === "PLACE"
    ? p.options.filter((o): o is typeof o & { position: Pos } => !!o.position)
    : [];
}
export const ancestralPlacementAt = (state: Readonly<GameState>, pos: Pos) =>
  ancestralPlacementOptions(state).find(
    (o) => o.position.x === pos.x && o.position.y === pos.y,
  );
