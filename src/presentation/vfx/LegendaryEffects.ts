import { Sprite, Texture, Rectangle, type Container } from "pixi.js";
import type { Pos, GameEvent, GameState } from "../../game";
import type { FxGeometry } from "./ElementEffects";
import { loadSharedTexture } from "../pixi/paintedTextures";
type Ability = Extract<GameEvent, { type: "LEGENDARY_ABILITY" }>;
type Clip = {
  s: Sprite;
  row: number;
  from: Pos;
  to: Pos;
  age: number;
  duration: number;
  ground: boolean;
  projectile: boolean;
};
/** Original raster sequences on the premium effect clock. No renderer, gameplay timer or Graphics. */
export class LegendaryEffects {
  private frames: Texture[] = [];
  private job: Promise<void> | null = null;
  private clips: Clip[] = [];
  private free: Sprite[] = [];
  private warnings: Sprite[] = [];
  private warningTiles: Pos[] = [];
  private warningKey = "";
  private warningRow = 4;
  private clock = 0;
  private disposed = false;
  private count = 0;
  reduced = false;
  constructor(
    private actors: Container,
    private ground: Container,
    private geometry: FxGeometry,
  ) {}
  async prepare() {
    if (this.frames.length || this.disposed) return;
    if (this.job) return this.job;
    this.job = loadSharedTexture("/art/legendary-ranked/abilities-atlas.png")
      .then((atlas) => {
        if (this.disposed) return;
        const w = atlas.width / 6,
          h = atlas.height / 6;
        this.frames = Array.from(
          { length: 36 },
          (_, i) =>
            new Texture({
              source: atlas.source,
              frame: new Rectangle((i % 6) * w, Math.floor(i / 6) * h, w, h),
            }),
        );
      })
      .finally(() => {
        this.job = null;
      });
    return this.job;
  }
  sync(state: Readonly<GameState>) {
    const a = state.legendary?.announced,
      key = a ? JSON.stringify(a) : "";
    if (key === this.warningKey) return;
    this.warningKey = key;
    this.warningRow = a?.ability === "ROYAL_CHARGE" ? 1 : 4;
    for (const s of this.warnings) s.destroy();
    this.warnings = [];
    this.warningTiles = a?.tiles.slice(0, 16) ?? [];
    if (!this.frames.length) return;
    for (const p of this.warningTiles) {
      const s = new Sprite(
        this.frames[(a?.ability === "VOID_RIFT" ? 4 : 1) * 6],
      );
      s.anchor.set(0.5, 0.82);
      s.eventMode = "none";
      s.alpha = 0.65;
      this.ground.addChild(s);
      this.warnings.push(s);
      this.position(s, p, true, 1.1);
    }
  }
  private position(s: Sprite, p: Pos, ground: boolean, size: number) {
    const c = this.geometry.center(p),
      f = this.geometry.footprint(p);
    s.position.set(c.x, c.y);
    s.width = f.w * size;
    s.height = ground ? f.h * size : s.width;
    s.zIndex = this.geometry.depth(c) + 3;
  }
  /** A short painted anticipation on the existing effect clock; no gameplay timer. */
  anticipate(e: Ability, duration: number) {
    const row = e.ability === 'ROYAL_CHARGE' ? 1 : e.ability === 'KING_STOMP' ? 2 : 4;
    for (const p of e.tiles.slice(0, 12)) this.spawn(row, p, p, true, false, duration);
  }
  play(e: Ability) {
    const row =
      e.ability === "PHASE" && e.bossId === "ogre_king"
        ? 1
        : e.ability === "BRUTAL_AXE"
          ? 0
          : e.ability === "ROYAL_CHARGE"
            ? 1
            : e.ability === "KING_STOMP"
              ? 2
              : e.ability === "ABYSS_SPEAR"
                ? 3
                : e.ability === "VOID_RIFT"
                  ? 4
                  : 5;
    const points = e.tiles.length ? e.tiles : [e.pos];
    if (e.ability === "ABYSS_SPEAR") {
      this.spawn(row, e.pos, points[0]!, false, true, 450);
      return;
    }
    for (const p of points.slice(0, 12))
      this.spawn(
        row,
        p,
        p,
        e.ability === "VOID_RIFT" || e.ability === "KING_STOMP",
        false,
        1300,
      );
  }
  private spawn(
    row: number,
    from: Pos,
    to: Pos,
    ground: boolean,
    projectile: boolean,
    duration: number,
  ) {
    if (!this.frames.length || this.disposed) return;
    const s =
      this.free.pop() ??
      (this.count < 48 ? (this.count++, new Sprite()) : null);
    if (!s) return;
    s.anchor.set(0.5, ground ? 0.82 : 0.65);
    s.eventMode = "none";
    s.rotation = 0;
    s.alpha = 1;
    s.tint = 0xffffff;
    (ground ? this.ground : this.actors).addChild(s);
    this.clips.push({
      s,
      row,
      from: { ...from },
      to: { ...to },
      age: 0,
      duration: this.reduced ? 180 : duration,
      ground,
      projectile,
    });
  }
  tick(ms: number) {
    this.clock += ms;
    for (let i = this.clips.length - 1; i >= 0; i--) {
      const c = this.clips[i]!;
      c.age += ms;
      const t = Math.min(1, c.age / c.duration);
      c.s.texture = this.frames[c.row * 6 + Math.min(5, Math.floor(t * 6))]!;
      this.position(c.s, c.to, c.ground, 1.65);
      if (c.projectile) {
        const a = this.geometry.center(c.from),
          b = this.geometry.center(c.to);
        c.s.position.set(
          a.x + (b.x - a.x) * t,
          a.y + (b.y - a.y) * t - this.geometry.footprint(c.to).w * 0.6,
        );
        c.s.rotation = Math.atan2(b.y - a.y, b.x - a.x);
        c.s.width = this.geometry.footprint(c.to).w * 1.1;
        c.s.height = c.s.width * 0.6;
      }
      c.s.alpha = t > 0.8 ? (1 - t) / 0.2 : 1;
      if (t === 1) {
        c.s.removeFromParent();
        this.free.push(c.s);
        this.clips.splice(i, 1);
      }
    }
    for (let i = 0; i < this.warnings.length; i++) {
      const s = this.warnings[i]!;
      s.texture =
        this.frames[this.warningRow * 6 + (Math.floor(this.clock / 240) % 3)]!;
      this.position(s, this.warningTiles[i]!, true, 1.05);
      s.alpha = 0.5 + Math.sin(this.clock / 360) * 0.12;
    }
  }
  clear() {
    for (const c of this.clips) {
      c.s.removeFromParent();
      this.free.push(c.s);
    }
    this.clips = [];
    for (const s of this.warnings) s.destroy();
    this.warnings = [];
    this.warningTiles = [];
    this.warningKey = "";
  }
  destroy() {
    this.disposed = true;
    this.clear();
    for (const s of this.free) s.destroy();
    this.free = [];
    for (const f of this.frames) f.destroy(false);
    this.frames = [];
  }
  get snapshot() {
    return {
      active: this.clips.length,
      allocated: this.count,
      warningSprites: this.warnings.length,
      frames: this.frames.length,
    };
  }
}
