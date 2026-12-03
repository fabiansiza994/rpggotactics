import { Texture, Rectangle } from "pixi.js";
import type { Pos, GameEvent } from "../../game";
import { PaintedEffectPool } from "./PaintedEffectPool";
import { loadSharedTexture } from "../pixi/paintedTextures";
export const ANCESTRAL_V2_ROWS: Readonly<Record<string, number>> = {
  spectral_shadow: 0,
  ritual_essence: 1,
  ancestral_vitality: 2,
  ancestral_fury: 3,
  ancestral_return: 4,
  soul_usurpation: 5,
  ancient_blood_curse: 6,
  soul_vessel: 7,
  anubis_pact: 8,
  judgment_blessing: 9,
};
export class AncestralV2Effects extends PaintedEffectPool {
  private loading: Promise<void> | null = null;
  private dead = false;
  private spellAspect = 1;
  get requested() {
    return true;
  }
  override get ready() {
    return !this.dead && this.frames.length === 84;
  }
  override async prepare() {
    if (this.ready || this.dead) return;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const [spells, flows] = await Promise.all([
        loadSharedTexture("/art/ancestral-secrets-2/spell-vfx.png"),
        loadSharedTexture("/art/ancestral-secrets-2/flow-vfx.png"),
      ]);
      if (this.dead) return;
      this.spellAspect = spells.height / 10 / (spells.width / 6);
      this.frames = [
        ...Array.from(
          { length: 60 },
          (_, i) =>
            new Texture({
              source: spells.source,
              frame: new Rectangle(
                ((i % 6) * spells.width) / 6,
                (Math.floor(i / 6) * spells.height) / 10,
                spells.width / 6,
                spells.height / 10,
              ),
            }),
        ),
        ...Array.from(
          { length: 24 },
          (_, i) =>
            new Texture({
              source: flows.source,
              frame: new Rectangle(
                ((i % 6) * flows.width) / 6,
                (Math.floor(i / 6) * flows.height) / 4,
                flows.width / 6,
                flows.height / 4,
              ),
            }),
        ),
      ];
    })().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }
  cast(
    cardId: string,
    pos: Pos,
    phase: "charge" | "resolve",
    duration: number,
  ) {
    const row = ANCESTRAL_V2_ROWS[cardId];
    if (row === undefined) return false;
    const start = row * 6,
      frames =
        phase === "charge"
          ? [start, start + 1, start + 2]
          : [start + 2, start + 3, start + 4, start + 5],
      at = this.lifted(pos, 0.45),
      scale = this.geometry.footprint(pos).w / 96,
      width = (this.reduced ? 86 : 118) * scale;
    this.blendedSprite(
      frames,
      at,
      width,
      duration,
      (t, s) => {
        s.height = width * this.spellAspect;
        s.alpha =
          (this.reduced ? 0.48 : 0.86) * Math.min(1, t * 8, (1 - t) * 6);
        s.y = at.y - Math.sin(t * Math.PI) * 8 * scale;
      },
      false,
      true,
    );
    return true;
  }
  trigger(
    e: Extract<GameEvent, { type: "ANCESTRAL_TRIGGER" }>,
    duration: number,
  ) {
    if ((e.kind === "DRAIN" || e.kind === "LINK") && e.from) {
      const from = this.lifted(e.from, 0.45),
        to = this.lifted(e.pos, 0.45),
        row = e.kind === "DRAIN" ? 1 : 0,
        frames = Array.from({ length: 6 }, (_, i) => 60 + row * 6 + i),
        distance = Math.hypot(to.x - from.x, to.y - from.y),
        at = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
        scale = this.geometry.footprint(e.pos).w / 96;
      this.blendedSprite(
        frames,
        at,
        Math.max(1, distance),
        duration,
        (t, s) => {
          s.height = (this.reduced ? 24 : 40) * scale;
          s.rotation = Math.atan2(to.y - from.y, to.x - from.x);
          s.alpha = 0.9 * Math.min(1, t * 8, (1 - t) * 6);
        },
        false,
        true,
      );
      return;
    }
    if (e.kind === "CONTROL") {
      if (e.amount > 0)
        this.cast("soul_usurpation", e.pos, "resolve", duration);
      return;
    }
    if (e.kind === "PACT") {
      this.cast("anubis_pact", e.pos, "resolve", duration);
      return;
    }
    const row = e.kind === "EXPLODE" ? 2 : 3,
      at = this.lifted(e.pos, 0.35),
      scale = this.geometry.footprint(e.pos).w / 96,
      width =
        (e.kind === "EXPLODE" ? 140 + Math.min(5, e.amount) * 15 : 120) * scale;
    this.blendedSprite(
      Array.from({ length: 6 }, (_, i) => 60 + row * 6 + i),
      at,
      width,
      duration,
      (t, s) => {
        s.alpha = (this.reduced ? 0.5 : 0.92) * Math.min(1, t * 7, (1 - t) * 5);
      },
      e.kind === "EXPLODE",
      true,
    );
  }
  override destroy() {
    this.dead = true;
    super.destroy();
  }
}
