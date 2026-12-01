import { Container, Graphics } from "pixi.js";
/** Ten fading samples of the actual rendered path; no ticker, textures, RNG or pointer events. */
export class IncarnationTrail extends Container {
  private ink = new Graphics();
  private points: { x: number; y: number; age: number }[] = [];
  private active = false;
  private frame = 0;
  private wasMoving = false;
  private stop = 0;
  private clock = 0;
  constructor() {
    super();
    this.eventMode = "none";
    this.ink.eventMode = "none";
    this.addChild(this.ink);
    this.visible = false;
  }
  sync(active: boolean) {
    this.active = active;
    this.visible = active;
    if (!active) {
      this.points = [];
      this.ink.clear();
      this.wasMoving = false;
      this.stop = 0;
    }
  }
  tick(
    ms: number,
    reduced: boolean,
    moving: boolean,
    x: number,
    y: number,
    sx = 1,
    sy = 1,
  ) {
    if (!this.active) return;
    this.clock += ms;
    this.stop = Math.max(0, this.stop - ms);
    if (this.wasMoving && !moving) this.stop = 180;
    this.wasMoving = moving;
    for (const p of this.points) p.age += ms;
    this.points = this.points.filter((p) => p.age < 420);
    if (reduced) {
      this.points = [];
      this.ink
        .clear()
        .ellipse(0, 0, 25, 7)
        .fill({ color: 0x5acfff, alpha: 0.05 });
      return;
    }
    this.frame += ms;
    if (this.frame < 45) return;
    this.frame = 0;
    const last = this.points.at(-1);
    if (last && Math.hypot(last.x - x, last.y - y) > 100) this.points = [];
    if (moving && (!last || Math.hypot(last.x - x, last.y - y) > 4)) {
      this.points.push({ x, y, age: 0 });
      if (this.points.length > 10) this.points.shift();
    }
    this.ink
      .clear()
      .ellipse(0, 0, 27, 8)
      .fill({
        color: 0x4ebfff,
        alpha: 0.055 + 0.025 * Math.sin(this.clock / 340),
      });
    for (let i = 0; i < 3; i++) {
      const a = this.clock / 330 + i * 2.1,
        px = Math.cos(a) * 21,
        py = Math.sin(a) * 5;
      this.ink
        .poly([px, py, px + 3, py - 5, px - 2, py - 10], false)
        .stroke({
          color: i === 1 ? 0xe3faff : 0x65dcff,
          width: 1,
          alpha: 0.28,
        });
    }
    if (this.stop > 0)
      this.ink
        .ellipse(0, 0, 18 + (1 - this.stop / 180) * 14, 5)
        .stroke({
          color: 0xd3f8ff,
          width: 1.6,
          alpha: (this.stop / 180) * 0.5,
        });
    for (const p of this.points) {
      const px = (p.x - x) / (sx || 1),
        py = (p.y - y) / (sy || 1),
        a = (1 - p.age / 420) * 0.48;
      this.ink
        .poly(
          [px - 8, py - 2, px - 2, py - 7, px + 2, py - 3, px + 7, py - 8],
          false,
        )
        .stroke({ color: 0x45baff, width: 3, alpha: a * 0.2 })
        .poly(
          [px - 8, py - 2, px - 2, py - 7, px + 2, py - 3, px + 7, py - 8],
          false,
        )
        .stroke({ color: 0xb9efff, width: 1, alpha: a });
    }
  }
  get snapshot() {
    return { active: this.active, samples: this.points.length, maxSamples: 10 };
  }
  override destroy() {
    this.points = [];
    super.destroy({ children: true });
  }
}
