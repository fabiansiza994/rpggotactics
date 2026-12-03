import {beforeEach,it,expect,vi} from 'vitest';
import {Container,Texture,TextureSource} from 'pixi.js';
import {AncestralEffects} from '../src/presentation/vfx/AncestralEffects';
import {ANCESTRAL_VFX_ROWS} from '../src/presentation/vfx/ancestralRecipe';
import {loadSharedTexture} from '../src/presentation/pixi/paintedTextures';
vi.mock('../src/presentation/pixi/paintedTextures',()=>({loadSharedTexture:vi.fn()}));
const geometry={center:(p:{x:number;y:number})=>({x:p.x*96,y:p.y*48}),footprint:()=>({w:96,h:48}),quad:()=>[],depth:(p:{y:number})=>p.y};
beforeEach(()=>{vi.clearAllMocks();vi.mocked(loadSharedTexture).mockResolvedValue(new Texture({source:new TextureSource({width:1254,height:1254})}));});
for(const reduced of [false,true])for(const cardId of Object.keys(ANCESTRAL_VFX_ROWS))it(cardId+' has a bounded, disposable painted VFX (reduced '+reduced+')',async()=>{
 const actors=new Container(),ground=new Container(),fx=new AncestralEffects(actors,ground,geometry,'ancestral',16,'png');fx.reduced=reduced;fx.beginBatch();await Promise.all([fx.prepare(),fx.prepare()]);expect(loadSharedTexture).toHaveBeenCalledTimes(1);expect(fx.ready).toBe(true);
 for(let n=0;n<4;n++){expect(fx.play(cardId,{x:2,y:3},'charge',650)).toBe(true);fx.tick(650);fx.play(cardId,{x:2,y:3},'resolve',1400);fx.tick(700);expect(actors.children).toHaveLength(1);expect(actors.children[0]!.eventMode).toBe('none');fx.tick(700);expect(actors.children).toHaveLength(0);}
 expect(fx.snapshot.allocated).toBe(1);fx.play(cardId,{x:2,y:3},'resolve',1400);fx.clear();expect(actors.children).toHaveLength(0);const atlas=await vi.mocked(loadSharedTexture).mock.results[0]!.value as Texture;fx.destroy();expect(fx.ready).toBe(false);expect(atlas.source.destroyed).toBe(false);
});
it('late atlas loading cannot resurrect a disposed VFX scene',async()=>{let finish!:(t:Texture)=>void;vi.mocked(loadSharedTexture).mockReturnValue(new Promise(r=>{finish=r;}));const actors=new Container(),fx=new AncestralEffects(actors,new Container(),geometry,'ancestral',16,'png');const job=fx.prepare();fx.destroy();finish(new Texture({source:new TextureSource({width:1254,height:1254})}));await job;expect(fx.ready).toBe(false);expect(actors.children).toHaveLength(0);});
it('rejects a malformed atlas and ignores unrelated cards',async()=>{vi.mocked(loadSharedTexture).mockResolvedValue(Texture.EMPTY);const fx=new AncestralEffects(new Container(),new Container(),geometry,'ancestral',16,'png');await expect(fx.prepare()).rejects.toThrow('ANCESTRAL_ATLAS_GRID_INVALID');expect(fx.play('fireball',{x:0,y:0},'charge',650)).toBe(false);fx.destroy();});
