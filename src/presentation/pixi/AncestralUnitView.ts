import { Container, Sprite, Texture, Rectangle } from "pixi.js";
import type { Unit } from "../../game";
import { loadSharedTexture } from "./paintedTextures";
/** Lazy painted status layer; follows UnitView's anchor, projection and existing clock. */
export class AncestralUnitView extends Container {
  private sprite = new Sprite();
  private frames: Texture[] = [];
  private pending: Promise<void> | null = null;
  private dead = false;
  private mode: "CONTROL" | "VESSEL" | null = null;
  private actorHeight = 96;
  private energy = 0;
  constructor() {
    super();
    this.eventMode = "none";
    this.sprite.eventMode = "none";
    this.sprite.anchor.set(0.5);
    this.sprite.blendMode = "add";
    this.addChild(this.sprite);
    this.visible = false;
  }
  sync(unit: Unit, height: number) {
    this.mode = unit.temporarySoulControl
      ? "CONTROL"
      : unit.soulVessel && unit.soulVessel.energy > 0
        ? "VESSEL"
        : null;
    this.energy = unit.soulVessel?.energy ?? 0;
    this.actorHeight = height;
    this.visible = !!this.mode;
    if (this.mode && !this.frames.length && !this.pending)
      this.pending = this.prepare().finally(() => {
        this.pending = null;
      });
  }
  private async prepare() {
    try {
      const [spell, flow] = await Promise.all([
        loadSharedTexture("/art/ancestral-secrets-2/spell-vfx.png"),
        loadSharedTexture("/art/ancestral-secrets-2/flow-vfx.png"),
      ]);
      if (this.dead) return;
      this.frames = [
        ...Array.from(
          { length: 6 },
          (_, i) =>
            new Texture({
              source: spell.source,
              frame: new Rectangle(
                (i * spell.width) / 6,
                (5 * spell.height) / 10,
                spell.width / 6,
                spell.height / 10,
              ),
            }),
        ),
        ...Array.from(
          { length: 6 },
          (_, i) =>
            new Texture({
              source: flow.source,
              frame: new Rectangle(
                (i * flow.width) / 6,
                flow.height / 4,
                flow.width / 6,
                flow.height / 4,
              ),
            }),
        ),
      ];
    } catch {
      console.warn("Ancestral painted status layer unavailable");
    }
  }
  tick(clock: number, reduced: boolean) {
    if (!this.mode || !this.frames.length || this.dead) return;
    const i = reduced ? 2 : Math.floor(clock / 190) % 6,
      control = this.mode === "CONTROL";
    this.sprite.texture = this.frames[(control ? 0 : 6) + i]!;
    this.sprite.position.set(0, -this.actorHeight * 0.43);
    this.sprite.width = this.actorHeight * (control ? 1 : 0.75);
    this.sprite.height = this.actorHeight * (control ? 1.25 : 0.5);
    this.sprite.alpha = control
      ? 0.42
      : Math.min(0.7, 0.16 + this.energy * 0.07);
  }
  override destroy() {
    this.dead = true;
    for (const t of this.frames) t.destroy(false);
    this.frames = [];
    super.destroy({ children: true });
  }
}
