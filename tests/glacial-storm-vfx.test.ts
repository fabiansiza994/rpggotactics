import { Container, Texture, TextureSource } from 'pixi.js';
import { GlacialStormEffects } from '../src/presentation/vfx/GlacialStormEffects';
vi.mock('../src/presentation/pixi/paintedTextures',()=>({loadSharedTexture:async()=>new Texture({source:new TextureSource({width:1536,height:1792})})}));
import { describe, it, expect, vi } from 'vitest';
import { GLACIAL_TILE_MS, glacialTravel, glacialDuration } from '../src/presentation/vfx/glacialStormRecipe';
import { compileTimeline } from '../src/presentation/vfx/spellTimeline';
import { makeEngine, mutable, p, setHand, unit } from './helpers';

describe('Glacial storm PixelFX registration', () => {
 it('arrives at each authoritative cell exactly when damage/HP presentation is scheduled', () => {
  const e=makeEngine({hero:{heroId:'mage',pos:p(1,2)},enemies:[{id:'orc',enemyId:'orc_warrior',pos:p(3,2)}]});
  mutable(e).player.energy=30;unit(e,'orc').hp=unit(e,'orc').maxHp=20;
  const [uid]=setHand(e,['glacial_storm']);const result=e.dispatch({type:'PLAY_CARD',cardUid:uid!,target:p(5,2)});
  expect(result.ok).toBe(true);if(!result.ok)return;
  for(const reduced of [false,true]){
   const {cues}=compileTimeline(result.events,id=>id,reduced);
   const start=cues.find(c=>c.kind==='spellImpact')!;
   expect(start.event.type).toBe('CARD_PLAYED');if(start.event.type!=='CARD_PLAYED')throw Error('Missing event');
   const path=start.event.affectedTiles;
   for(const cue of cues.filter(c=>c.kind==='event'&&c.event.type==='UNIT_DAMAGED')){
    if(cue.event.type!=='UNIT_DAMAGED')continue;
    const hit=cue.event.pos;
    const index=path.findIndex(pos=>pos.x===hit.x&&pos.y===hit.y);
    expect(cue.at-start.at).toBe(reduced?0:index*GLACIAL_TILE_MS);
    if(!reduced)expect(glacialTravel(cue.at-start.at,path.length,false)).toBe(index);
   }
  }
 });
 it('clamps at the final affected cell without extending the mechanical path',()=>{
  expect(glacialTravel(0,1,false)).toBe(0);
  expect(glacialTravel(9999,4,false)).toBe(3);
  expect(glacialTravel(GLACIAL_TILE_MS/2,4,false)).toBe(.5);
  expect(glacialTravel(0,4,true)).toBe(3);
 });
});

it('reprojects a travelling billboard on camera changes and releases every finite sprite',async()=>{
 const actors=new Container();let rotated=false;
 const fx=new GlacialStormEffects(actors,{center:p=>rotated?{x:p.y*96,y:p.x*48}:{x:p.x*96,y:p.y*48},footprint:()=>({w:96,h:48}),quad:()=>[],depth:p=>p.y});
 await fx.prepared;expect(fx.snapshot.frames).toBe(60);
 fx.play([{x:2,y:2},{x:3,y:2},{x:4,y:2}],false,false);fx.tick(GLACIAL_TILE_MS/2);
 expect(actors.children[0]!.x).toBe(240);rotated=true;fx.tick(0);
 expect(actors.children[0]!.x).toBe(192);expect(actors.children[0]!.y).toBe(120);
 fx.clear();expect(actors.children).toHaveLength(0);
 for(let i=0;i<20;i++){fx.play([{x:2,y:2},{x:3,y:2}],false,false);fx.tick(glacialDuration(2,false));expect(fx.snapshot.active).toBe(0);}
 for(let i=0;i<10;i++)fx.play([{x:2,y:2}],true,false);
 expect(fx.snapshot.active).toBe(8);fx.destroy();expect(actors.children).toHaveLength(0);expect(fx.snapshot.frames).toBe(0);
});

it('ties the painted impact to its requested tile and clears finite clips',async()=>{
 const actors=new Container(),fx=new GlacialStormEffects(actors,{center:p=>({x:p.x*96,y:p.y*48}),footprint:()=>({w:96,h:48}),quad:()=>[],depth:p=>p.y});
 await fx.prepared;fx.impact({x:3,y:2},false);
 expect(actors.children[0]!.position.x).toBe(288);expect(actors.children[0]!.position.y).toBe(96);
 fx.tick(500);expect(fx.snapshot.impacts).toBe(0);expect(actors.children).toHaveLength(0);
 fx.impact({x:2,y:2},true);fx.tick(120);expect(fx.snapshot.impacts).toBe(0);
 fx.destroy();
});
