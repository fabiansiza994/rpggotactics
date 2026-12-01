import type { GameState } from "../../game";
import type { FxGeometry } from "../vfx/ElementEffects";
import type { ArenaBounds } from "../responsive/battleFit";
import { resonanceAnchors } from "../../game/domain/combat/resonance";
export const resonanceTowerWidth = (geo: FxGeometry) =>
  Math.max(42, Math.min(105, geo.footprint({ x: 0, y: 0 }).w * 1.18));
export function resonanceOwnerIndex(
  state: Readonly<GameState>,
  ownerId: string,
) {
  const owners = [
    ...new Set([
      ...state.units.filter((u) => u.kind === "HERO").map((u) => u.id),
      ...(state.publicDiscardZones ?? []).map((z) => z.heroId),
      ...Object.keys(state.resonanceNetworks ?? {}),
    ]),
  ].sort();
  return Math.max(0, owners.indexOf(ownerId));
}
export function resonanceFoot(
  state: Readonly<GameState>,
  ownerId: string,
  corner: number,
  pos: { x: number; y: number },
  geo: FxGeometry,
) {
  const offset = resonanceOwnerIndex(state, ownerId) * 0.42;
  return geo.center({
    x: pos.x + (corner === 0 || corner === 3 ? -offset : offset),
    y: pos.y + (corner < 2 ? -offset : offset),
  });
}
/** Exact projected envelope, including full sprites, construction bolt and animated arcs.
 * Reserve all four corners from the first tower so construction never keeps shrinking the board. */
export function resonanceFraming(
  state: Readonly<GameState> | undefined,
  geo: FxGeometry,
): ArenaBounds | null {
  if (!state || state.resonanceRules !== 1) return null;
  const networks = Object.values(state.resonanceNetworks ?? {}).filter(
    (n) => n.towers.length > 0,
  );
  if (!networks.length) return null;
  const width = resonanceTowerWidth(geo),
    height = width * 1.23,
    points = networks.flatMap((n) =>
      resonanceAnchors(state.board.width, state.board.height).map(
        (fallback, corner) =>
          resonanceFoot(
            state,
            n.ownerId,
            corner,
            n.towers.find((t) => t.corner === corner)?.pos ?? fallback,
            geo,
          ),
      ),
    );
  const half = Math.max(...points.map((p) => Math.abs(p.x) + width / 2 + 48));
  return {
    left: -half,
    right: half,
    top: Math.min(...points.map((p) => p.y - height - 48)),
    bottom: Math.max(...points.map((p) => p.y + 32)),
  };
}
