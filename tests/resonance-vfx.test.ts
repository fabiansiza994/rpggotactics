import { it, expect, vi } from "vitest";
import { Texture } from "pixi.js";
import { makeEngine, mutable } from "./helpers";
import { ResonanceNetworkView } from "../src/presentation/pixi/ResonanceNetworkView";
import { loadSharedTexture } from "../src/presentation/pixi/paintedTextures";
import { resonanceAnchors } from "../src/game/domain/combat/resonance";
vi.mock("../src/presentation/pixi/paintedTextures", () => ({
  loadSharedTexture: vi.fn(),
}));
it("bounded tower resources survive projection changes and clean up without capturing input", async () => {
  vi.mocked(loadSharedTexture).mockResolvedValue(Texture.EMPTY);
  const geometry = {
    center: (p: { x: number; y: number }) => ({ x: p.x * 90, y: p.y * 45 }),
    footprint: () => ({ w: 90, h: 45 }),
    quad: () => [],
    depth: (p: { y: number }) => p.y,
  };
  const view = new ResonanceNetworkView(geometry),
    e = makeEngine();
  view.sync(e.state);
  await Promise.resolve();
  mutable(e).resonanceNetworks = {
    a: {
      ownerId: "a",
      active: true,
      bonus: 2,
      lastBuiltTurn: 4,
      usedCardUids: ["a", "b", "c", "d"],
      towers: resonanceAnchors(7, 5).map((pos, corner) => ({ pos, corner })),
    },
  };
  view.sync(e.state);
  for (let i = 0; i < 100; i++) view.tick(40, false);
  expect(view.snapshot.sprites).toBe(4);
  expect(view.root.eventMode).toBe("none");
  expect(view.overlay.eventMode).toBe("none");
  view.tick(40, true);
  view.destroy();
  expect(view.root.destroyed).toBe(true);
  expect(view.overlay.destroyed).toBe(true);
  expect(view.snapshot.sprites).toBe(0);
});
it("late shared texture load never resurrects a disposed scene", async () => {
  let complete!: (t: Texture) => void;
  vi.mocked(loadSharedTexture).mockReturnValue(
    new Promise((r) => (complete = r)),
  );
  const v = new ResonanceNetworkView({
    center: (p) => p,
    footprint: () => ({ w: 90, h: 45 }),
    quad: () => [],
    depth: (p) => p.y,
  });
  v.destroy();
  complete(Texture.EMPTY);
  await Promise.resolve();
  expect(v.snapshot.sprites).toBe(0);
});
