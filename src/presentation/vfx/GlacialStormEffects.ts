import { Rectangle, Sprite, Texture, type Container } from 'pixi.js';
import type { Pos } from '../../game';
import { loadSharedTexture } from '../pixi/paintedTextures';
import type { FxGeometry } from './ElementEffects';
import { GLACIAL_TILE_MS, GLACIAL_DISSIPATE_MS, glacialDuration, glacialTravel } from './glacialStormRecipe';

type Storm = { sprite: Sprite; path: readonly Pos[]; age: number; duration: number; enhanced: boolean; reduced: boolean };
type Impact = { sprite: Sprite; pos: Pos; age: number; duration: number; reduced: boolean };
const ROOT='/art/vfx/glacial-storm/';

/** Owner-selected B: native-resolution PixelFX-derived fluid ice volume.
 * Uses the existing asset gate and scene clock; no filters or procedural frame painting.
 * MIT attribution and resolution/pivots accompany the atlas pages. */
export class GlacialStormEffects {
  private frames: Texture[] = [];
  private impactFrames: Texture[] = [];
  private live: Storm[] = [];
  private impacts: Impact[] = [];
  private disposed = false;
  private job?: Promise<void>;
  constructor(private actors: Container, private geometry: FxGeometry) {}
  get prepared(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.job) return this.job;
    this.job = Promise.all([
      ...[0,1,2,3].map(i=>loadSharedTexture(`${ROOT}energy-ice-v2-${i}.png`)),
      loadSharedTexture(`${ROOT}impact-v2.png`),
    ]).then(pages => {
      if (this.disposed) return;
      this.frames = Array.from({ length: 60 }, (_, i) => new Texture({
        source: pages[Math.floor(i/16)]!.source,
        frame: new Rectangle((i%4)*384, Math.floor((i%16)/4)*448, 384, 448),
      }));
      this.impactFrames = Array.from({length:16},(_,i)=>new Texture({
        source:pages[4]!.source,frame:new Rectangle((i%4)*384,Math.floor(i/4)*320,384,320),
      }));
    }).catch(() => { console.warn('Glacial storm atlas unavailable; retaining ICE hit fallback.'); });
    return this.job;
  }
  get snapshot() { return { active: this.live.length, impacts:this.impacts.length, frames: this.frames.length }; }
  play(path: readonly Pos[], enhanced: boolean, reduced: boolean): void {
    if (!path.length || this.disposed || !this.frames.length || this.live.length >= 8) return;
    const sprite = new Sprite(this.frames[0]);
    sprite.anchor.set(.5,382/448);
    sprite.eventMode = 'none';
    this.actors.addChild(sprite);
    const storm: Storm = { sprite, path: path.map(p => ({ ...p })), enhanced, reduced, age: 0,
      duration: glacialDuration(path.length,reduced) };
    this.live.push(storm);
    this.position(storm);
  }
  /** Called only by this card's authoritative UNIT_DAMAGED cue, together with HP animation. */
  impact(pos:Pos,reduced:boolean):void {
    if(this.disposed||!this.impactFrames.length||this.impacts.length>=16)return;
    const sprite=new Sprite(this.impactFrames[0]);sprite.anchor.set(.5,.75);sprite.eventMode='none';
    this.actors.addChild(sprite);
    const clip:Impact={sprite,pos:{...pos},age:0,duration:reduced?120:500,reduced};
    this.impacts.push(clip);this.positionImpact(clip);
  }
  private positionImpact(c:Impact):void {
    const at=this.geometry.center(c.pos),t=c.age/c.duration;
    c.sprite.position.set(at.x,at.y);
    c.sprite.scale.set(this.geometry.footprint(c.pos).w/96*.65);
    c.sprite.texture=this.impactFrames[Math.min(15,Math.floor(t*16))]!;
    c.sprite.zIndex=this.geometry.depth(at)+3;
    c.sprite.alpha=(c.reduced?.45:1)*(1-t*.3);
  }
  private position(s: Storm): void {
    const travel = glacialTravel(s.age, s.path.length, s.reduced), i = Math.floor(travel), f = travel - i;
    // Reproject each tick. Camera orientation cannot leave a stale screen-space track.
    const a = this.geometry.center(s.path[i]!), b = this.geometry.center(s.path[Math.min(i+1,s.path.length-1)]!);
    const at={x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f};
    const end=s.reduced?0:Math.max(0,(s.age-s.path.length*GLACIAL_TILE_MS)/GLACIAL_DISSIPATE_MS);
    const grow=s.reduced?1:Math.min(1,s.age/160);
    const aw=this.geometry.footprint(s.path[i]!).w,bw=this.geometry.footprint(s.path[Math.min(i+1,s.path.length-1)]!).w;
    s.sprite.position.set(at.x,at.y-end*22);
    // Upright billboard. Native 384x448 frames retain the approved B silhouette and scale.
    s.sprite.scale.set((aw+(bw-aw)*f)/96*.63*(s.enhanced?1.1:1)*(.72+.28*grow+end*.15));
    s.sprite.zIndex=this.geometry.depth(at)+1;
    s.sprite.alpha=s.reduced?.55*(1-s.age/s.duration):grow*(1-end*.5);
    s.sprite.texture=this.frames[s.reduced?12:Math.min(59,Math.floor(s.age/s.duration*60))]!;
  }
  tick(ms: number): void {
    for (let i=this.live.length-1;i>=0;i--) {
      const s=this.live[i]!;s.age+=Math.max(0,ms);
      if(s.age>=s.duration){s.sprite.destroy();this.live.splice(i,1);}else this.position(s);
    }
    for(let i=this.impacts.length-1;i>=0;i--){
      const c=this.impacts[i]!;c.age+=Math.max(0,ms);
      if(c.age>=c.duration){c.sprite.destroy();this.impacts.splice(i,1);}else this.positionImpact(c);
    }
  }
  clear(): void {
    for(const s of this.live)s.sprite.destroy();this.live.length=0;
    for(const c of this.impacts)c.sprite.destroy();this.impacts.length=0;
  }
  destroy(): void {
    this.disposed=true;this.clear();
    // Views belong to this scene; the shared loader retains ownership of the GPU atlas sources.
    for(const frame of [...this.frames,...this.impactFrames])frame.destroy(false);
    this.frames.length=0;this.impactFrames.length=0;
  }
}
