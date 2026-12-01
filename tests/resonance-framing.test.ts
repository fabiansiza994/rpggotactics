import { it, expect } from "vitest";
import { makeEngine, mutable } from "./helpers";
import {
  GridProjection,
  projectionPreset,
} from "../src/presentation/pixi/GridProjection";
import { resonanceAnchors } from "../src/game/domain/combat/resonance";
import {
  resonanceFraming,
  resonanceFoot,
  resonanceTowerWidth,
} from "../src/presentation/pixi/resonanceFraming";
import { fitBattlefield } from "../src/presentation/responsive/battleFit";
it("complete tower silhouettes and arc envelopes fit mobile portrait/landscape, tablet and desktop at every rotation", () => {
  for (const [w, h] of [
    [390, 300],
    [844, 190],
    [1024, 450],
    [1440, 650],
  ])
    for (const turn of [0, 1, 2, 3] as const) {
      const e = makeEngine(),
        state = mutable(e),
        p = new GridProjection({
          cols: state.board.width,
          rows: state.board.height,
          tile: 96,
          ...projectionPreset(w!, h!),
          quarterTurn: turn,
        }),
        geo = {
          center: (p0: { x: number; y: number }) => p.getUnitAnchor(p0),
          footprint: (p0: { x: number; y: number }) => p.footprint(p0),
          quad: () => [],
          depth: (p0: { x: number; y: number }) => p0.y,
        };
      state.resonanceNetworks = {};
      for (const owner of ["a", "b"])
        state.resonanceNetworks[owner] = {
          ownerId: owner,
          towers: resonanceAnchors(state.board.width, state.board.height).map(
            (pos, corner) => ({ pos, corner }),
          ),
          usedCardUids: [],
          lastBuiltTurn: 1,
          active: true,
          bonus: 2,
        };
      const b = resonanceFraming(state, geo)!;
      const fit = fitBattlefield(w!, h!, b),
        width = resonanceTowerWidth(geo);
      for (const n of Object.values(state.resonanceNetworks))
        for (const t of n.towers) {
          const f = resonanceFoot(state, n.ownerId, t.corner, t.pos, geo);
          expect(
            fit.x + (f.x - width / 2 - 18) * fit.scale,
          ).toBeGreaterThanOrEqual(0);
          expect(
            fit.x + (f.x + width / 2 + 18) * fit.scale,
          ).toBeLessThanOrEqual(w!);
          expect(
            fit.y + (f.y - width * 1.23 - 44) * fit.scale,
          ).toBeGreaterThanOrEqual(0);
          expect(fit.y + (f.y + 12) * fit.scale).toBeLessThanOrEqual(h!);
        }
    }
});
it("empty and historical battles keep their original framing; first tower reserves the entire network", () => {
  const e = makeEngine(),
    s = mutable(e),
    geo = {
      center: (p: { x: number; y: number }) => ({ x: p.x * 90, y: p.y * 45 }),
      footprint: () => ({ w: 90, h: 45 }),
      quad: () => [],
      depth: (p: { y: number }) => p.y,
    };
  expect(resonanceFraming(s, geo)).toBeNull();
  s.resonanceNetworks = {
    a: {
      ownerId: "a",
      towers: [{ corner: 0, pos: resonanceAnchors(7, 5)[0]! }],
      usedCardUids: [],
      lastBuiltTurn: 1,
      active: false,
      bonus: 0,
    },
  };
  const first = resonanceFraming(s, geo);
  s.resonanceNetworks.a!.towers = resonanceAnchors(7, 5).map((pos, corner) => ({
    pos,
    corner,
  }));
  expect(resonanceFraming(s, geo)).toEqual(first);
  delete s.resonanceRules;
  expect(resonanceFraming(s, geo)).toBeNull();
});
