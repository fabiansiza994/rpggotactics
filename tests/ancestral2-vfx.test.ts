import { beforeEach, it, expect, vi } from "vitest";
import { Container, Texture, TextureSource } from "pixi.js";
import {
  AncestralV2Effects,
  ANCESTRAL_V2_ROWS,
} from "../src/presentation/vfx/AncestralV2Effects";
import { AncestralUnitView } from "../src/presentation/pixi/AncestralUnitView";
import { loadSharedTexture } from "../src/presentation/pixi/paintedTextures";
import type { Unit } from "../src/game";
vi.mock("../src/presentation/pixi/paintedTextures", () => ({
  loadSharedTexture: vi.fn(),
}));
const geometry = {
  center: (p: { x: number; y: number }) => ({ x: p.x * 96, y: p.y * 48 }),
  footprint: () => ({ w: 96, h: 48 }),
  quad: () => [],
  depth: (p: { y: number }) => p.y,
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadSharedTexture).mockImplementation(
    async (p) =>
      new Texture({
        source: new TextureSource({
          width: p.includes("spell") ? 793 : 1536,
          height: p.includes("spell") ? 1983 : 1024,
        }),
      }),
  );
});
for (const reduced of [false, true])
  it(
    "all ten painted spells release views without destroying shared sources; reduced=" +
      reduced,
    async () => {
      const actors = new Container(),
        ground = new Container(),
        fx = new AncestralV2Effects(
          actors,
          ground,
          geometry,
          "ancestral-v2",
          48,
          "png",
        );
      fx.reduced = reduced;
      fx.beginBatch();
      await Promise.all([fx.prepare(), fx.prepare()]);
      expect(loadSharedTexture).toHaveBeenCalledTimes(2);
      expect(fx.ready).toBe(true);
      for (const id of Object.keys(ANCESTRAL_V2_ROWS)) {
        expect(fx.cast(id, { x: 2, y: 3 }, "charge", 650)).toBe(true);
        fx.tick(650);
        fx.cast(id, { x: 2, y: 3 }, "resolve", 1500);
        fx.tick(750);
        expect(actors.children.length).toBeGreaterThan(0);
        fx.tick(750);
        expect(actors.children).toHaveLength(0);
      }
      for (const kind of [
        "LINK",
        "DRAIN",
        "CONTROL",
        "PACT",
        "RESTORE",
        "EXPLODE",
      ] as const) {
        fx.trigger(
          {
            type: "ANCESTRAL_TRIGGER",
            kind,
            unitId: "u",
            sourceId: "s",
            from: { x: 0, y: 1 },
            pos: { x: 3, y: 2 },
            amount: 5,
          },
          1500,
        );
        fx.tick(1500);
        expect(actors.children).toHaveLength(0);
        expect(ground.children).toHaveLength(0);
      }
      expect(fx.snapshot.allocated).toBeLessThanOrEqual(2);
      const atlases = await Promise.all(
        vi.mocked(loadSharedTexture).mock.results.map((r) => r.value),
      );
      fx.destroy();
      expect(fx.ready).toBe(false);
      for (const atlas of atlases) expect(atlas.source.destroyed).toBe(false);
    },
  );
it("late spell loading cannot resurrect disposed effects", async () => {
  const jobs: Array<(t: Texture) => void> = [];
  vi.mocked(loadSharedTexture).mockImplementation(
    () => new Promise((r) => jobs.push(r)),
  );
  const actors = new Container(),
    fx = new AncestralV2Effects(
      actors,
      new Container(),
      geometry,
      "ancestral-v2",
      48,
      "png",
    );
  const p = fx.prepare();
  fx.destroy();
  jobs.forEach((r) => r(Texture.EMPTY));
  await p;
  expect(fx.ready).toBe(false);
  expect(actors.children).toHaveLength(0);
});
it("persistent status art follows the existing clock, ignores input, and preserves atlas ownership", async () => {
  const view = new AncestralUnitView();
  view.sync({ temporarySoulControl: { turnsLeft: 5 } } as Unit, 120);
  await Promise.resolve();
  await Promise.resolve();
  view.tick(400, false);
  expect(view.visible).toBe(true);
  expect(view.eventMode).toBe("none");
  const atlases = await Promise.all(
    vi.mocked(loadSharedTexture).mock.results.map((r) => r.value),
  );
  view.sync({ soulVessel: { energy: 4 } } as Unit, 120);
  view.tick(900, true);
  view.sync({} as Unit, 120);
  expect(view.visible).toBe(false);
  view.destroy();
  for (const t of atlases) expect(t.source.destroyed).toBe(false);
});
