import {sourceFacingSign} from '../src/presentation/qa/locomotion/gaitGeometry';
import {describe,it,expect} from 'vitest';
import {LEGENDARY_ANIMATIONS,phantomFacingScale,phantomScreenFacing} from '../src/presentation/pixi/legendaryAnimations';
import {cardinalView,directionalFacing} from '../src/presentation/pixi/directionalFacing';
import {resolutionTiming} from '../src/presentation/vfx/resolutionProfiles';
describe('phantom facing and readable burst',()=>{
 it('supports facing in both phantom phases',()=>{for(const id of ['abyss_phantom','abyss_phantom:phase2'])expect(LEGENDARY_ANIMATIONS[id]?.directionalUrls).toBeDefined();});
 it('turns the left-facing artwork to the actual screen direction',()=>{for(const [x,sign] of [[-1,1],[1,-1]])expect(phantomFacingScale(cardinalView(directionalFacing({x:0,y:0},{x:x!,y:0},'S',true)))).toBe(sign);});
 it('gives Burst a readable expansion and fade without slowing unrelated spells',()=>{expect(resolutionTiming('arcane_burst',false)).toMatchObject({cast:520,aftermath:1250,total:2020});expect(resolutionTiming('magic_missile',false).cast).toBe(240);});
 it('preserves the shorter reduced-motion presentation',()=>{expect(resolutionTiming('arcane_burst',true).total).toBe(400);});
});

describe('boss stillness and diagonal phantom movement',()=>{
 it('uses horizontal travel even when vertical travel dominates',()=>{for(const dx of [-10,-0.1,0.1,10])expect(phantomScreenFacing(dx,'E')).toBe(dx<0?'W':'E');expect(phantomScreenFacing(0,'W')).toBe('W');});
 it('holds one idle frame through both phases',()=>{for(const id of ['ogre_king','ogre_king:phase2','abyss_phantom','abyss_phantom:phase2'])expect(LEGENDARY_ANIMATIONS[id]!.clips.idle).toMatchObject({count:1,animatedIdle:true});});
});

it("keeps source orientation consistent with the left-facing phantom atlas",()=>{expect(sourceFacingSign("abyss_phantom")).toBe(-1);expect(phantomFacingScale("left")).toBe(1);expect(phantomFacingScale("right")).toBe(-1);});
