import {describe,it,expect,vi} from 'vitest';
import {Assets,Container,Texture,TextureSource} from 'pixi.js';
import {PixelFxEffects} from '../src/presentation/vfx/PixelFxEffects';
const geometry={center:(p:{x:number;y:number})=>({x:p.x*96,y:p.y*48}),footprint:()=>({w:96,h:48}),quad:()=>[],depth:(p:{y:number})=>p.y};
describe('PixelFX presentation resource lifecycle',()=>{
 it('shares atlas sources across two live scenes and unloads only after both release',async()=>{
  const load=vi.spyOn(Assets,'load').mockResolvedValue(new Texture({source:new TextureSource({width:1536,height:1280})}) as unknown as Record<string,unknown>);
  const unload=vi.spyOn(Assets,'unload').mockResolvedValue();
  const a=new PixelFxEffects(new Container(),new Container(),geometry),b=new PixelFxEffects(new Container(),new Container(),geometry);
  await Promise.all([a.prepare([],['heal']),b.prepare([],['heal'])]);expect(load).toHaveBeenCalledTimes(1);
  a.destroy();expect(unload).not.toHaveBeenCalled();b.destroy();await vi.waitFor(()=>expect(unload).toHaveBeenCalledTimes(1));
  load.mockRestore();unload.mockRestore();
 });
 it('reprojects active effects, bounds the pool and releases finite clips',async()=>{
  const load=vi.spyOn(Assets,'load').mockResolvedValue(new Texture({source:new TextureSource({width:1536,height:1280})}) as unknown as Record<string,unknown>);
  const unload=vi.spyOn(Assets,'unload').mockResolvedValue();let rotation=false;const actors=new Container();
  const fx=new PixelFxEffects(actors,new Container(),{...geometry,center:p=>rotation?{x:p.y*96,y:p.x*48}:geometry.center(p)});
  await fx.prepare([],['frost']);fx.effect('frost',{x:3,y:2});expect(actors.children[0]!.x).toBe(288);rotation=true;fx.tick(1);expect(actors.children[0]!.x).toBe(192);
  for(let i=0;i<100;i++)fx.effect('frost',{x:2,y:2});expect(fx.snapshot.allocated).toBe(64);
  fx.tick(1000);expect(fx.snapshot.active).toBeGreaterThan(0);fx.tick(1000);expect(fx.snapshot.active).toBe(0);expect(actors.children).toHaveLength(0);fx.destroy();await vi.waitFor(()=>expect(unload).toHaveBeenCalledTimes(1));
  load.mockRestore();unload.mockRestore();
 });
 it('adds more chain links at distance without enlarging them, including camera changes',async()=>{
  const load=vi.spyOn(Assets,'load').mockResolvedValue(new Texture({source:new TextureSource({width:2304,height:1280})}) as unknown as Record<string,unknown>);
  const unload=vi.spyOn(Assets,'unload').mockResolvedValue();let rotated=false;
  const actors=new Container(),fx=new PixelFxEffects(actors,new Container(),{...geometry,center:p=>rotated?{x:p.y*96,y:p.x*48}:geometry.center(p)});
  await fx.prepare([],['chain']);fx.link('chain',{x:2,y:2},{x:3,y:2});
  const near=actors.children.map(s=>({w:s.width,h:s.height}));fx.clear();
  fx.link('chain',{x:2,y:2},{x:5,y:2});expect(actors.children.length).toBeGreaterThan(near.length);
  actors.children.forEach((s,i)=>{expect(s.width).toBeCloseTo(near[i%2]!.w);expect(s.height).toBeCloseTo(near[i%2]!.h);});
  rotated=true;fx.tick(50);actors.children.forEach((s,i)=>expect(s.width).toBeCloseTo(near[i%2]!.w));
  fx.destroy();await vi.waitFor(()=>expect(unload).toHaveBeenCalledTimes(1));load.mockRestore();unload.mockRestore();
 });
 it('does not attach late resources after a scene is destroyed during loading',async()=>{
  let finish!:(t:Texture)=>void;const pending=new Promise<Texture>(r=>{finish=r;});
  const load=vi.spyOn(Assets,'load').mockReturnValue(pending as unknown as ReturnType<typeof Assets.load>),unload=vi.spyOn(Assets,'unload').mockResolvedValue();
  const actors=new Container(),fx=new PixelFxEffects(actors,new Container(),geometry),prepared=fx.prepare([],['smoke']);fx.destroy();
  finish(new Texture({source:new TextureSource({width:1536,height:1280})}));await prepared;
  expect(fx.snapshot.banks).toBe(0);expect(actors.children).toHaveLength(0);await vi.waitFor(()=>expect(unload).toHaveBeenCalledTimes(1));
  load.mockRestore();unload.mockRestore();
 });
});
