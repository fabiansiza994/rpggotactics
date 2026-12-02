import{describe,it,expect}from'vitest';
import{CharacterAnimator}from'../src/presentation/pixi/CharacterAnimator';
import{LEGENDARY_ANIMATIONS,OGRE_SIDE_ATLASES,ogreSideClip}from'../src/presentation/pixi/legendaryAnimations';
import{hasDirectionalAtlas}from'../src/presentation/pixi/characterAnimations';
import{cardinalView,directionalFacing}from'../src/presentation/pixi/directionalFacing';
import{compileTimeline}from'../src/presentation/vfx/spellTimeline';
import type{GameEvent}from'../src/game';
const cue:Extract<GameEvent,{type:'LEGENDARY_ABILITY'}>={type:'LEGENDARY_ABILITY',bossId:'ogre_king',unitId:'champion-b',ability:'ROYAL_CHARGE',stage:'EXECUTE',pos:{x:5,y:2},tiles:[{x:4,y:2},{x:3,y:2},{x:2,y:2}]};
const move:Extract<GameEvent,{type:'UNIT_MOVED'}>={type:'UNIT_MOVED',unitId:'champion-b',from:{x:5,y:2},to:{x:2,y:2},path:[{x:4,y:2},{x:3,y:2},{x:2,y:2}],cost:3,mode:'CHARGE'};
const damage:Extract<GameEvent,{type:'UNIT_DAMAGED'}>={type:'UNIT_DAMAGED',unitId:'champion-a',sourceId:'champion-b',damageType:'PHYSICAL',pos:{x:1,y:2},rawAmount:6,armorMitigated:0,shieldAbsorbed:0,hpLost:6,hpAfter:14};
describe('Ogre authored directional movement and preparation',()=>{
 it('registers independently authored left and right resources for both phases',()=>{expect(OGRE_SIDE_ATLASES.left).not.toBe(OGRE_SIDE_ATLASES.right);expect(hasDirectionalAtlas('ogre_king')).toBe(true);expect(hasDirectionalAtlas('ogre_king:phase2')).toBe(true);for(const id of ['ogre_king','ogre_king:phase2'])expect(LEGENDARY_ANIMATIONS[id]!.clips.guard).toMatchObject({loop:true,loopStart:4,count:6});});
 it('selects the authored side before movement instead of flipping the frontal painting',()=>{expect(cardinalView(directionalFacing({x:5,y:2},{x:4,y:2},'S',true))).toBe('left');expect(cardinalView(directionalFacing({x:1,y:2},{x:2,y:2},'S',true))).toBe('right');});
 it('uses dedicated planted preparation frames, separate from running frames',()=>{expect(ogreSideClip('guard')).toEqual([36,37,38,39,40,41]);expect(ogreSideClip('run')).toEqual([6,7,8,9,10,11]);expect(ogreSideClip('charge')).toEqual([18,19,20,21,22,23]);});
 it('adds genuine anticipation sprites to axe and stomp without shifting their contact indices',()=>{expect(ogreSideClip('attack')).toEqual([42,43,44,15,16,17]);expect(ogreSideClip('cast')).toEqual([45,46,47,27,28,29]);expect(ogreSideClip('idle',true)).toEqual([32]);});
 it('holds the charge preparation through a full response turn and resumes after a hit',()=>{const clips={...LEGENDARY_ANIMATIONS.ogre_king!.clips},a=new CharacterAnimator(clips,()=>{},()=>{});a.setRestMotion('guard');a.tick(12000,false);expect(a.state).toBe('guard');expect([4,5]).toContain(a.frameIndex);a.play('hit');a.tick(300,false);expect(a.state).toBe('guard');a.setRestMotion('idle');expect(a.state).toBe('idle');});
 it('plays a readable executed run along the real path, with damage after arrival',()=>{const p=compileTimeline([cue,move,damage],x=>x,false),m=p.cues.find(c=>c.kind==='move')!,hp=p.cues.find(c=>c.event===damage)!;expect(m.at).toBe(600);expect(m.duration).toBe(900);expect(hp.at).toBeGreaterThanOrEqual(m.at+m.duration);expect(move.to).toEqual({x:2,y:2});});
 it('retains reduced-motion timing and existing normal charge presentation',()=>{const reduced=compileTimeline([cue,move,damage],x=>x,true).cues.find(c=>c.kind==='move')!;expect(reduced.duration).toBe(300);const normal=compileTimeline([move],x=>x,false).cues.find(c=>c.kind==='move')!;expect(normal.duration).toBe(160);});
});
