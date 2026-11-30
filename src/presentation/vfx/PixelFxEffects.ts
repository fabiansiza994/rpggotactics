import {PREMIUM2_PACE} from './premium2Timing';
import {PREMIUM2_ATLASES} from './premium2Atlas';
import {Assets,Rectangle,Sprite,Texture,type Container} from 'pixi.js';
import type {GameEvent,Pos} from '../../game';
import type {FxGeometry} from './ElementEffects';
import {AssetQueue} from '../loading/AssetQueue';
import {pixelBanks,type PixelBank,type PixelRecipe} from './premium2Recipes';
type Point={x:number;y:number};
type Clip={sprite:Sprite;age:number;duration:number;update:(t:number,s:Sprite)=>void};
// A scene owns its frame views; pages are shared only while a scene needs them.
// Unload/reacquire are serialized so a new battle cannot receive a destroyed source.
const queue=new AssetQueue(3);
type Page={refs:number;job:Promise<Texture>;unload?:Promise<void>};
const pages=new Map<PixelBank,Page>();
const pageUrl=(bank:PixelBank)=>`/art/vfx/premium2/${bank}.png`;
function acquirePage(bank:PixelBank):Promise<Texture>{
 let page=pages.get(bank);
 if(!page){page={refs:0,job:queue.run(()=>Assets.load<Texture>(pageUrl(bank)))};pages.set(bank,page);}
 else if(page.unload){page.job=page.unload.then(()=>queue.run(()=>Assets.load<Texture>(pageUrl(bank))));page.unload=undefined;}
 page.refs++;return page.job;
}
function releasePage(bank:PixelBank):void{
 const page=pages.get(bank);if(!page||--page.refs>0)return;
 const unload=page.job.then(()=>Assets.unload(pageUrl(bank))).catch(()=>{});page.unload=unload;
 void unload.then(()=>{if(page.refs===0&&page.unload===unload)pages.delete(bank);});
}
/** Bounded raster clips on the existing world clock. Texture pages load only for admitted
 * public events; no combat inference, renderer, ticker, filters or state mutation. */
export class PixelFxEffects {
 private acquired=new Set<PixelBank>();private failed=new Set<PixelBank>();
 private frames=new Map<PixelBank,Texture[]>();private jobs=new Map<PixelBank,Promise<void>>();
 private clips:Clip[]=[];private free:Sprite[]=[];private created=0;private disposed=false;
 reduced=false;
 constructor(private actors:Container,private ground:Container,private geometry:FxGeometry){}
 get snapshot(){return {active:this.clips.length,allocated:this.created,banks:this.frames.size};}
 has(bank:PixelBank):boolean{return !!this.frames.get(bank)?.length;}
 async prepare(events:readonly GameEvent[],extra:readonly PixelBank[]=[]):Promise<void>{
  await Promise.all([...new Set([...pixelBanks(events),...extra])].map(bank=>this.prepareBank(bank)));
 }
 private prepareBank(bank:PixelBank):Promise<void>{
  if(this.disposed||this.has(bank)||this.failed.has(bank))return Promise.resolve();const old=this.jobs.get(bank);if(old)return old;
  this.acquired.add(bank);
  const job=acquirePage(bank).then(atlas=>{
   if(this.disposed)return;const d=PREMIUM2_ATLASES[bank];
   this.frames.set(bank,Array.from({length:d.n},(_,i)=>new Texture({source:atlas.source,frame:new Rectangle(i%d.cols*d.cw,Math.floor(i/d.cols)*d.ch,d.cw,d.ch),orig:new Rectangle(0,0,d.w,d.h),trim:new Rectangle(d.x,d.y,d.cw,d.ch)})));
  }).catch(()=>{this.failed.add(bank);console.warn(`PixelFX ${bank} unavailable; retaining existing presentation.`);}).finally(()=>this.jobs.delete(bank));
  this.jobs.set(bank,job);return job;
 }
 texture(bank:PixelBank,index=0):Texture|undefined{return this.frames.get(bank)?.[index];}
 private spawn(bank:PixelBank,duration:number,update:Clip['update'],ground=false):boolean{
  if(this.disposed||!this.has(bank))return false;
  const sprite=this.free.pop()??(this.created<64?(this.created++,new Sprite()):null);if(!sprite)return true;
  sprite.texture=this.frames.get(bank)![0]!;sprite.anchor.set(.5,.7875);sprite.position.set(0);sprite.scale.set(1);sprite.alpha=1;sprite.rotation=0;sprite.tint=0xffffff;sprite.eventMode='none';
  (ground?this.ground:this.actors).addChild(sprite);
  const clip={sprite,age:0,duration:Math.max(1,duration),update};this.clips.push(clip);update(0,sprite);return true;
 }
 private frame(bank:PixelBank,t:number,charge=false):Texture{
  const frames=this.frames.get(bank)!;return frames[this.reduced?Math.min(8,frames.length-1):Math.min(frames.length-1,charge?Math.floor(t*7):Math.floor(t*(frames.length-1)))]!;
 }
 effect(bank:PixelBank,at:Pos,duration:number=PREMIUM2_PACE.effect,size=1.6,ground=false,charge=false,opacity=1):boolean{
  if(bank==='heart'||bank==='arrow'||bank==='rope'||bank==='bond'||bank==='chain')return false;
  const total=this.reduced?Math.min(160,duration):duration;
  return this.spawn(bank,total,(t,s)=>{
   const c=this.geometry.center(at),f=this.geometry.footprint(at);s.position.set(c.x,c.y);
   s.width=f.w*size;s.height=s.width*(ground?f.h/f.w:320/256);
   s.texture=this.frame(bank,t,charge);s.alpha=opacity*(this.reduced?.45:1)*(charge?Math.sin(Math.PI*t)*.5:1)*(this.reduced?1-t:1);
   s.zIndex=this.geometry.depth(c)+2;
  },ground);
 }
 charge(recipe:PixelRecipe,from:Pos,target:Pos,duration:number):boolean{
  if(!this.has(recipe.bank))return false;
  if(recipe.bank==='heart')return this.effect('frost',target,duration,1.2,false,true);
  if(recipe.mode==='link')return true; // Body anticipation stays intact; the tether follows release.
  const bank=recipe.bank==='bond'?'blood':recipe.bank;
  if(bank==='blood'&&!this.has(bank))return true;
  this.effect(bank,from,duration,recipe.size??1.3,false,true,.55);return true;
 }
 impact(recipe:PixelRecipe,from:Pos,at:Pos,tiles:readonly Pos[]):boolean{
  if(!this.has(recipe.bank))return false;
  if(recipe.bank==='heart')return false; // Phase-counted glyph and fall own their presentation.
  if(recipe.mode==='link'){
   this.link(recipe.bank==='rope'?'rope':recipe.bank==='chain'?'chain':'bond',from,at,recipe.bank==='rope'?950:PREMIUM2_PACE.link);
   return true;
  }
  if(recipe.damage)return true; // Contact is emitted by UNIT_DAMAGED, beside the HP change.
  const ground=recipe.mode==='path'||recipe.bank==='flow';
  const points=recipe.mode==='area'||recipe.mode==='path'?tiles.length?tiles:[at]:[at];
  for(const tile of points.slice(0,12))this.effect(recipe.bank,tile,recipe.mode==='birth'?PREMIUM2_PACE.birth:PREMIUM2_PACE.effect,recipe.size??1.6,ground);
  // A quiet ground residue never changes or replaces the authoritative terrain overlay.
  if(['frost','flow','snow','smoke'].includes(recipe.bank))for(const tile of points.slice(0,8))this.effect(recipe.bank,tile,PREMIUM2_PACE.residue,1.25,true,false,.13);
  return true;
 }
 hit(recipe:PixelRecipe,pos:Pos):void{
  const bank=recipe.bank==='chain'?'iron':recipe.bank==='bond'?'blood':recipe.bank==='heart'?'shatter':recipe.bank;
  this.effect(bank,pos,PREMIUM2_PACE.contact,1.6,false);
 }
 area(bank:PixelBank,tiles:readonly Pos[],duration:number=PREMIUM2_PACE.effect):boolean{
  if(!this.has(bank))return false;for(const tile of tiles.slice(0,12))this.effect(bank,tile,duration,1.5);return true;
 }
 link(bank:'bond'|'rope'|'chain',from:Pos,to:Pos,duration:number=PREMIUM2_PACE.link):boolean{
  if(bank==='chain'){
   // Repeat fixed-size links instead of stretching one image across the whole distance.
   const a=this.lift(from,.45),b=this.lift(to,.45),scale=this.geometry.footprint(to).w/96;
   const count=Math.min(48,Math.max(2,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/(9*scale))+1));
   let spawned=false;
   for(let i=0;i<count;i++)spawned=this.spawn(bank,this.reduced?100:duration,(t,s)=>{
    const start=this.lift(from,.45),end=this.lift(to,.45),k=i/(count-1),unit=this.geometry.footprint(to).w/96;
    const sag=Math.sin(k*Math.PI)*(4+Math.sin(t*Math.PI*2)*1.5)*unit;
    s.anchor.set(.5,.5);s.position.set(start.x+(end.x-start.x)*k,start.y+(end.y-start.y)*k+sag);
    s.rotation=Math.atan2(end.y-start.y,end.x-start.x);
    s.texture=this.frame(bank,t);s.width=14*unit;s.height=(i%2?1.8:4.7)*unit;
    s.alpha=(this.reduced?.35:1)*(1-t*.4);s.zIndex=this.geometry.depth(this.geometry.center(to))+2+(i%2?0:.01);
   })||spawned;
   return spawned;
  }
  return this.spawn(bank,this.reduced?100:duration,(t,s)=>{
   const a=this.lift(from,.45),b=this.lift(to,.45),scale=this.geometry.footprint(to).w/96;
   s.anchor.set(0,.5);s.position.set(a.x,a.y);s.rotation=Math.atan2(b.y-a.y,b.x-a.x);
   s.width=Math.max(1,Math.hypot(b.x-a.x,b.y-a.y));s.height=(bank==='rope'?64:105)*scale;
   s.texture=this.frame(bank,t);s.alpha=(this.reduced?.35:1)*(1-t*.4);s.zIndex=this.geometry.depth(this.geometry.center(to))+2;
  });
 }
 forbidden(pos:Pos,stage:'gather'|'sacrifice'|'seal',duration?:number):boolean{
  return this.effect('blood',pos,duration??(stage==='gather'?420:stage==='sacrifice'?1000:1450),stage==='seal'?1.9:1.5,stage==='seal',stage==='gather');
 }
 arrow(from:Pos,to:Pos,duration:number,kind='normal',origin?:Point,passAt?:Pos,strong=false):boolean{
  let passed=false;const types=['normal','fire','ice','poison','smoke','gold'],index=types.indexOf(kind),material=index<0?0:index;
  return this.spawn('arrow',duration,(t,s)=>{
   const a=origin??this.lift(from,.55),b=this.lift(to,.5),ga=this.geometry.center(from),gb=this.geometry.center(to);
   s.anchor.set(104/128,.5);s.position.set(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t);s.rotation=Math.atan2(b.y-a.y,b.x-a.x);
   s.scale.set(this.geometry.footprint(to).w/96*(strong?.58:.5));s.texture=this.frames.get('arrow')![material*6+Math.min(5,Math.floor(t*6))]!;
   s.zIndex=this.geometry.depth({x:ga.x+(gb.x-ga.x)*t,y:ga.y+(gb.y-ga.y)*t})+1;
   if(passAt&&!passed){const pass=this.geometry.center(passAt),fraction=Math.hypot(pass.x-ga.x,pass.y-ga.y)/Math.max(1,Math.hypot(gb.x-ga.x,gb.y-ga.y));if(t>=fraction){passed=true;this.arrowHit(passAt,'normal');}}
  });
 }
 arrowHit(at:Pos,key='normal',tiles:readonly Pos[]=[at],strong=false):boolean{
  const bank:PixelBank=key==='ice_arrow'?'shatter':key==='poison_arrow'?'feral':key==='smoke_arrow'?'smoke':key==='heart_shot'?'blood':'iron';
  if(!this.has(bank))return false;for(const tile of (key==='smoke_arrow'?tiles:[at]).slice(0,12))this.effect(bank,tile,strong?1500:PREMIUM2_PACE.contact,strong?2:1.3);return true;
 }
 snowball(from:Pos,to:Pos,duration:number,origin?:Point):boolean{
  return this.spawn('snow',duration,(t,s)=>{
   const a=origin??this.lift(from,.55),b=this.lift(to,.35);s.position.set(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t-(this.reduced?0:Math.sin(t*Math.PI)*16));
   s.texture=this.frame('snow',.2+t*.35);s.scale.set(this.geometry.footprint(to).w/96*.25);s.zIndex=this.geometry.depth(s.position);
  });
 }
 private lift(pos:Pos,k:number):Point{const c=this.geometry.center(pos);return {x:c.x,y:c.y-117*k*this.geometry.footprint(pos).w/96};}
 tick(ms:number):void{
  for(let i=this.clips.length-1;i>=0;i--){const c=this.clips[i]!;c.age+=Math.max(0,ms);if(c.age>=c.duration){c.sprite.removeFromParent();this.free.push(c.sprite);this.clips.splice(i,1);}else c.update(c.age/c.duration,c.sprite);}
 }
 clear():void{for(const c of this.clips){c.sprite.removeFromParent();this.free.push(c.sprite);}this.clips.length=0;}
 destroy():void{
  this.disposed=true;this.clear();for(const s of this.free)s.destroy();this.free.length=0;
  for(const frames of this.frames.values())for(const frame of frames)frame.destroy(false);this.frames.clear();
  for(const bank of this.acquired)releasePage(bank);this.acquired.clear();
 }
}
