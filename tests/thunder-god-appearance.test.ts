import {it,expect,vi} from 'vitest';
import {Texture,TextureSource} from 'pixi.js';
const mocked=vi.hoisted(()=>({frame:vi.fn(),clips:vi.fn(),master:vi.fn()}));
vi.mock('pixi.js',async original=>({...await original<typeof import('pixi.js')>(),ColorMatrixFilter:class{enabled=true;contrast(){}brightness(){}saturate(){}destroy(){}}}));
vi.mock('../src/presentation/pixi/paintedTextures',()=>({paintedCharacter:mocked.master,paintedAnimationFrame:mocked.frame,paintedAnimationClips:mocked.clips,paintedVerticalFrame:vi.fn(),wizardTexture:vi.fn(),loadSharedTexture:()=>Promise.resolve(new Texture({source:new TextureSource({width:1024,height:1024})}))}));
import {THUNDER_GOD_ID,THUNDER_GOD_LAYOUT,thunderGodActive} from '../src/presentation/pixi/thunderGodAppearance';
import {CHARACTER_ANIMATIONS,animationRegion} from '../src/presentation/pixi/characterAnimations';
import {UnitView} from '../src/presentation/pixi/UnitView';
import {GameEngine,DEFAULT_CONTENT} from '../src/game';
import {makeEngine,setHand,mutable,unit,ctxFor} from './helpers';
import {removeStatus} from '../src/game/domain/statuses/status-rules';
import {startFactionTurn} from '../src/game/domain/turn/turn-flow';
import {compileTimeline} from '../src/presentation/vfx/spellTimeline';
import {cardRecipe} from '../src/presentation/vfx/catalogRecipes';
const normal=new Texture({source:new TextureSource({width:256,height:256})}),god=new Texture({source:new TextureSource({width:887/4,height:887/4})});
const prepare=()=>{mocked.master.mockReturnValue(normal);mocked.frame.mockImplementation((id:string)=>id===THUNDER_GOD_ID?god:normal);mocked.clips.mockImplementation((id:string)=>new Map(Object.entries(CHARACTER_ANIMATIONS[id]!.clips).map(([m,c])=>[m,Array(c!.count).fill(id===THUNDER_GOD_ID?god:normal)])));const e=makeEngine();mutable(e).player.energy=20;return e;};
const cast=(e:GameEngine)=>{const[uid]=setHand(e,['thunder_incarnation']);const r=e.dispatch({type:'PLAY_CARD',cardUid:uid!,target:null});expect(r.ok).toBe(true);return r.events;};
it('has eight independently painted rows in each of four authored views; all frames remain inside the original atlas',()=>{
 expect(Object.keys(THUNDER_GOD_LAYOUT.directionalUrls!)).toEqual(['front','back','left','right']);for(const motion of ['idle','walk','attack','cast','hit','guard','ability','death'] as const){const c=THUNDER_GOD_LAYOUT.clips[motion]!;expect(c.count).toBe(4);for(let i=0;i<4;i++){const r=animationRegion(THUNDER_GOD_LAYOUT,motion,i,'front')!.frame;expect(r.x+r.width).toBeLessThanOrEqual(887);expect(r.y+r.height).toBeLessThanOrEqual(1774);}}
 expect(CHARACTER_ANIMATIONS.mage!.url).toBe('/art/animations/mage.webp');
});
it('changes the existing body on actual activation, retains it through all seven owner turns and restores the original at expiry',()=>{
 const e=prepare(),view=new UnitView('mage',e.heroId),h=unit(e,e.heroId),before=JSON.stringify(e.state);view.root.position.set(100,120);view.update(h,undefined,false);expect(view.animationSnapshot().artVariant).toBe('mage');expect(JSON.stringify(e.state)).toBe(before);cast(e);view.update(unit(e,e.heroId),undefined,false);expect(view.thunderGodActive).toBe(true);expect(view.animationSnapshot().artVariant).toBe(THUNDER_GOD_ID);for(let i=0;i<6;i++){startFactionTurn(ctxFor(e),'PLAYER');view.update(unit(e,e.heroId),undefined,false);view.tick(2000,false,false);expect(view.thunderGodActive).toBe(true);}startFactionTurn(ctxFor(e),'PLAYER');view.update(unit(e,e.heroId),undefined,false);view.tick(2000,false,false);expect(view.animationSnapshot().artVariant).toBe('mage');expect(view.root.position.x).toBe(100);expect(view.root.position.y).toBe(120);view.destroy();
});
it('reconnection selects transformed art immediately without replaying arrival, independent of temporary particles',()=>{
 const e=prepare();cast(e);const clone=GameEngine.fromSnapshot(JSON.parse(JSON.stringify(e.state)),DEFAULT_CONTENT,e.scenario),v=new UnitView('mage');v.update(unit(clone,clone.heroId),undefined,false);expect(v.animationSnapshot()).toMatchObject({artVariant:THUNDER_GOD_ID,motion:'idle'});v.tick(60000,true,false);expect(v.thunderGodActive).toBe(true);v.destroy();
});
it('uses all authored motions and directions without static Mage portraits or procedural breathing',()=>{
 const e=prepare();cast(e);const v=new UnitView('mage');v.update(unit(e,e.heroId),undefined,false);for(const [x,y,expected]of [[1,0,'right'],[-1,0,'left'],[0,-1,'back'],[0,1,'front']] as const){v.faceTarget({x:0,y:0},{x,y},true);for(const m of ['idle','walk','run','attack','cast','hit','guard','block','ability'] as const){v.resetMotion();expect(v.playAnimation(m,200)).toBe(true);v.tick(50,false,m==='walk');expect(v.animationSnapshot().artVariant).toBe(THUNDER_GOD_ID);expect(mocked.frame).toHaveBeenCalledWith(THUNDER_GOD_ID,expect.any(String),expect.any(Number),expected);}}v.destroy();
});
it('cleansing removes the appearance; death retains transformed death until the view is disposed',()=>{
 const e=prepare();cast(e);const v=new UnitView('mage');v.update(unit(e,e.heroId),undefined,false);removeStatus(ctxFor(e),unit(e,e.heroId),'THUNDER_INCARNATION','CLEANSED');v.update(unit(e,e.heroId),undefined,false);expect(v.thunderGodActive).toBe(false);cast(e);v.update(unit(e,e.heroId),undefined,false);unit(e,e.heroId).hp=0;v.update(unit(e,e.heroId),undefined,false);expect(v.playAnimation('death',600)).toBe(true);v.tick(650,false,false);expect(v.animationSnapshot()).toMatchObject({artVariant:THUNDER_GOD_ID,motion:'death'});v.destroy();expect(v.root.destroyed).toBe(true);
});
it('only the actual incarnation card gets its1550ms entry; status and mechanics stay authoritative and Avatar is unchanged',()=>{
 const e=prepare(),events=cast(e),saved=JSON.stringify(e.state),t=compileTimeline(events,id=>DEFAULT_CONTENT.cards[id]?.presentation.visualKey??id,false);expect(t.duration).toBeGreaterThanOrEqual(1200);expect(t.duration).toBeLessThanOrEqual(1800);const status=t.cues.find(c=>c.event.type==='STATUS_APPLIED'&&c.event.status==='THUNDER_INCARNATION')!,impact=t.cues.find(c=>c.kind==='spellImpact')!;expect(status.at).toBe(impact.at);expect(cardRecipe(DEFAULT_CONTENT.cards.thunder_incarnation!,events)).toMatchObject({variant:'thunder_incarnation',bank:'thunder-premium'});expect(cardRecipe(DEFAULT_CONTENT.cards.storm_avatar!,[]).variant).not.toBe('thunder_incarnation');expect(unit(e,e.heroId).statuses.find(s=>s.id==='THUNDER_INCARNATION')?.turnsLeft).toBe(7);expect(e.state.player.energy).toBe(16);expect(JSON.stringify(e.state)).toBe(saved);expect(thunderGodActive({...unit(e,e.heroId),defId:'warrior'})).toBe(false);
});
