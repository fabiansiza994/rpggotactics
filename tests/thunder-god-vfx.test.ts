import {it,expect,vi,beforeEach} from 'vitest';
import {Container,Texture,TextureSource} from 'pixi.js';
import {CatalogEffects} from '../src/presentation/vfx/CatalogEffects';
import {cardRecipe,catalogPilot} from '../src/presentation/vfx/catalogRecipes';
import {DEFAULT_CONTENT} from '../src/game';
import {loadSharedTexture} from '../src/presentation/pixi/paintedTextures';
vi.mock('../src/presentation/pixi/paintedTextures',()=>({loadSharedTexture:vi.fn()}));
beforeEach(()=>{vi.stubGlobal('location',{hostname:'localhost'});vi.stubGlobal('matchMedia',()=>({matches:false}));catalogPilot.enabled=true;vi.mocked(loadSharedTexture).mockResolvedValue(new Texture({source:new TextureSource({width:1024,height:1024})}));});
const geo={center:(p:{x:number;y:number})=>({x:p.x*96,y:p.y*48}),footprint:()=>({w:96,h:48}),depth:(p:{y:number})=>p.y,quad:()=>[]};
it.each([false,true])('entry/exit share bounded thunder sprites and release every transient effect (reduced=%s)',async reduced=>{
 const actors=new Container(),ground=new Container(),fx=new CatalogEffects(actors,ground,geo),recipe=cardRecipe(DEFAULT_CONTENT.cards.thunder_incarnation!,[]),p={x:2,y:2};fx.reduced=reduced;fx.beginBatch();await fx.prepare([recipe]);expect(fx.handles(recipe)).toBe(true);
 for(let i=0;i<20;i++){fx.charge(recipe,p,650);fx.tick(650);fx.impact(recipe,p,p,[p]);expect(fx.snapshot['thunder-premium'].active).toBeGreaterThan(0);fx.tick(800);fx.incarnationExit(p);fx.tick(400);expect(fx.snapshot['thunder-premium'].active).toBe(0);expect(actors.children).toHaveLength(0);expect(ground.children).toHaveLength(0);}
 expect(fx.snapshot['thunder-premium'].allocated).toBeLessThanOrEqual(48);fx.clear();fx.destroy();expect(actors.children).toHaveLength(0);
});

import {IncarnationArmourSparks} from '../src/presentation/pixi/IncarnationArmourSparks';
it('armour accents reuse two sprites and one shared load over many turns; clear and destruction release local texture views',async()=>{
 vi.mocked(loadSharedTexture).mockClear();const fx=new IncarnationArmourSparks(121);fx.sync(true);await Promise.resolve();await Promise.resolve();expect(fx.snapshot).toMatchObject({active:true,sprites:2,frames:4});for(let i=0;i<50;i++){fx.sync(true);fx.advance(200,false);}expect(loadSharedTexture).toHaveBeenCalledTimes(1);fx.sync(false);expect(fx.visible).toBe(false);fx.sync(true);fx.advance(100,true);expect(fx.children).toHaveLength(2);fx.destroy();expect(fx.snapshot.frames).toBe(0);expect(fx.destroyed).toBe(true);
});
