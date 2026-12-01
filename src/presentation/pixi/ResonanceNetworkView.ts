import {resonanceFoot,resonanceTowerWidth} from './resonanceFraming';
import { Container, Graphics, Sprite, Text, type Texture } from "pixi.js";
import type { GameState } from "../../game";
import type { FxGeometry } from "../vfx/ElementEffects";
import { loadSharedTexture } from "./paintedTextures";
/** One shared authored alpha sprite, bounded geometry, existing battle clock. No ticker/RNG/input. */
export class ResonanceNetworkView {
  readonly root = new Container();
  readonly overlay = new Container();
  private arcs = new Graphics();
  private dust = new Graphics();
  private banner = new Text({
    text: "¡RED DE RESONANCIA ACTIVADA!",
    style: {
      fontFamily: "Georgia",
      fontSize: 32,
      fontWeight: "bold",
      fill: 0xdafaff,
      stroke: { color: 0x062743, width: 5 },
      align: "center",
    },
  });
  private texture?: Texture;
  private disposed = false;
  private clock = 0;
  private paint = 0;
  private worldScale=1;
  setWorldScale(scale:number){this.worldScale=Math.max(.05,scale);}
  private initialized = false;
  private sprites = new Map<string, Sprite>();
  private born = new Map<string, number>();
  private counts = new Map<string, number>();
  private activated = new Map<string, number>();
  private state?: Readonly<GameState>;
  constructor(private geo: FxGeometry) {
    this.root.eventMode = this.overlay.eventMode = "none";
    this.root.addChild(this.arcs, this.dust);
    this.overlay.addChild(this.banner);
    this.banner.anchor.set(0.5);
    this.banner.visible = false;
    void loadSharedTexture("/art/resonance-tower/tower.png")
      .then((t) => {
        if (!this.disposed) this.texture = t;
      })
      .catch(() => {});
  }
  sync(state: Readonly<GameState>) {
    this.state = state;
    const ids = new Set<string>();
    for (const n of Object.values(
      state.resonanceRules === 1 ? (state.resonanceNetworks ?? {}) : {},
    )) {
      const old = this.counts.get(n.ownerId) ?? 0;
      if (this.initialized && old < 4 && n.active)
        this.activated.set(n.ownerId, this.clock + 1150);
      n.towers.forEach((t) => {
        const id = n.ownerId + ":" + t.corner;
        ids.add(id);
        if (!this.born.has(id))
          this.born.set(id, this.initialized ? this.clock : -10000);
      });
      this.counts.set(n.ownerId, n.towers.length);
    }
    for (const [id, s] of this.sprites)
      if (!ids.has(id)) {
        s.destroy();
        this.sprites.delete(id);
        this.born.delete(id);
      }
    const owners = new Set(
      Object.values(state.resonanceNetworks ?? {}).map((n) => n.ownerId),
    );
    for (const owner of this.counts.keys())
      if (!owners.has(owner)) {
        this.counts.delete(owner);
        this.activated.delete(owner);
      }
    this.initialized = true;
  }
  tick(ms: number, reduced: boolean) {
    this.clock += Math.min(ms, 100);
    this.paint += ms;
    if (this.paint < 33) return;
    this.paint = 0;
    const state = this.state;
    if (!state || this.disposed) return;
    this.arcs.clear();
    this.dust.clear();
    this.banner.visible = false;
    const networks = Object.values(
      state.resonanceRules === 1 ? (state.resonanceNetworks ?? {}) : {},
    ).sort((a, b) => a.ownerId.localeCompare(b.ownerId));
    networks.forEach((n) => {
      const seat = Math.max(0,[...new Set([...state.units.filter(u=>u.kind==='HERO').map(u=>u.id),...(state.publicDiscardZones??[]).map(z=>z.heroId),...Object.keys(state.resonanceNetworks??{})])].sort().indexOf(n.ownerId));
      const color = seat % 2 ? 0xe3b7ff : 0x88e7ff,
        points: { x: number; y: number }[] = [];
      const activation = this.clock - (this.activated.get(n.ownerId) ?? -10000);
      n.towers.forEach((t) => {
        const id = n.ownerId + ":" + t.corner;
        let s = this.sprites.get(id);
        if (!s && this.texture) {
          s = new Sprite(this.texture);
          s.anchor.set(0.5, 1);
          s.eventMode = "none";
          this.root.addChild(s);
          this.sprites.set(id, s);
        }
        if (!s) return;
        // Additional owners fan radially outward; all anchors remain exterior and camera-projected.
        const foot=resonanceFoot(state,n.ownerId,t.corner,t.pos,this.geo);
        const width=resonanceTowerWidth(this.geo),
          height = width * 1.23,
          age = this.clock - (this.born.get(id) ?? -10000),
          build = reduced ? 1 : Math.min(1, Math.max(0, age / 1150)),
          ease = 1 - Math.pow(1 - build, 3);
        s.width = width;
        s.height = height * (0.12 + 0.88 * ease);
        s.position.set(foot.x, foot.y + (1 - ease) * 12);
        s.alpha = (0.12 + 0.88 * ease) * (n.active ? 0.96 : 0.78);
        s.tint =
          n.active && activation >= 0 && activation < 2000
            ? 0xe3fbff
            : 0xffffff;
        const top = { x: foot.x, y: foot.y - height * 0.88 };
        points.push(top);
        const glow = n.active
          ? 0.22 + 0.08 * Math.sin(this.clock / 460 + t.corner)
          : 0.09 + n.towers.length * 0.02;
        this.dust
          .ellipse(foot.x, foot.y - 3, width * 0.34, width * 0.12)
          .fill({ color, alpha: glow });
        this.dust
          .circle(top.x, top.y, width * (n.active ? 0.15 : 0.09))
          .fill({ color, alpha: glow });
        if (age < 1200 && !reduced) {
          // Temporary ground fractures, separate from the non-colliding illustrated tower.
          for (let crack = 0; crack < 6; crack++) {
            const angle = (crack * Math.PI) / 3,
              reach = width * 0.38 * Math.min(1, age / 300);
            this.dust
              .moveTo(foot.x, foot.y)
              .lineTo(
                foot.x + Math.cos(angle + 0.12) * reach * 0.5,
                foot.y + Math.sin(angle + 0.12) * reach * 0.18,
              )
              .lineTo(
                foot.x + Math.cos(angle) * reach,
                foot.y + Math.sin(angle) * reach * 0.3,
              )
              .stroke({
                color: 0xc8e7eb,
                width: 1.2,
                alpha: 0.42 * (1 - age / 1200),
              });
          }
          for (let i = 0; i < 10; i++) {
            const a = i * 2.399,
              reach = (age / 1200) * width * 0.55;
            this.dust
              .circle(
                foot.x + Math.cos(a) * reach,
                foot.y +
                  Math.sin(a) * reach * 0.3 -
                  12 * Math.sin(Math.min(1, age / 1200) * Math.PI),
                1.4,
              )
              .fill({ color: 0xc5bca8, alpha: Math.max(0, 0.65 - age / 1700) });
          }
          this.bolt(
            { x: top.x - 16, y: top.y - 44 },
            top,
            color,
            0.7,
            age / 80,
          );
        }
        // Subtle current on the crystal/body; construction, inactive, charging and active states.
        if (
          !reduced &&
          (n.active || Math.floor(this.clock / 240 + t.corner) % 5 === 0)
        )
          this.bolt(
            { x: top.x, y: top.y + 5 },
            { x: foot.x + width * 0.1, y: foot.y - height * 0.35 },
            color,
            n.active ? 0.4 : 0.16,
            this.clock / 110 + t.corner,
          );
      });
      if (n.active && points.length === 4 && activation >= 0) {
        for (let i = 0; i < 4; i++) {
          const start = i * 340;
          if (activation >= 0 && activation < 2000 && activation < start)
            continue;
          const to = points[(i + 1) % 4]!,
            from = points[i]!;
          this.bolt(
            from,
            to,
            color,
            reduced ? 0.22 : 0.42 + 0.09 * Math.sin(this.clock / 200 + i),
            reduced ? 0 : this.clock / 80 + i,
          );
        }
        if (activation >= 0 && activation < 2200 && !reduced) {
          const center = this.geo.center({
            x: state.board.width / 2 - 0.5,
            y: state.board.height / 2 - 0.5,
          });
          const progress = Math.min(1, activation / 2000);
          this.dust
            .ellipse(
              center.x,
              center.y,
              progress * state.board.width * 40,
              progress * state.board.height * 15,
            )
            .stroke({ color, width: 3, alpha: 0.35 * (1 - progress) });
          this.banner.position.set(center.x, center.y - 180);
          this.banner.alpha = Math.min(
            1,
            activation / 250,
            (2200 - activation) / 400,
          );
          this.banner.visible = true;
        }
      }
    });
  }
  private bolt(
    a: { x: number; y: number },
    b: { x: number; y: number },
    color: number,
    alpha: number,
    time: number,
  ) {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy) || 1;
    for (const [width, mult] of [
      [5, 0.15],
      [1.5, 1],
    ] as const) {
      this.arcs.moveTo(a.x, a.y);
      for (let k = 1; k <= 32; k++) {
        const t = k / 32,
          w =
            k === 32
              ? 0
              : Math.sin(k * 7.23 + time * 2.1) * 13 +
                Math.sin(k * 3.7 - time) * 5;
        this.arcs.lineTo(
          a.x + dx * t - (dy / len) * w,
          a.y + dy * t + (dx / len) * w,
        );
      }
      this.arcs.stroke({ color, width:Math.max(width,(width>2?4:1.1)/this.worldScale), alpha: alpha * mult });
    }
  }
  get snapshot() {
    return {
      sprites: this.sprites.size,
      networks: this.counts.size,
      clock: this.clock,
    };
  }
  destroy() {
    this.disposed = true;
    this.root.destroy({ children: true });
    this.overlay.destroy({ children: true });
    this.sprites.clear();
    this.born.clear();
    this.counts.clear();
    this.activated.clear();
  }
}
