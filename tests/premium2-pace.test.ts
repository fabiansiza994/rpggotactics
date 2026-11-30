import {it,expect} from 'vitest';
import {resolutionTiming,resolutionProfile} from '../src/presentation/vfx/resolutionProfiles';
import {PREMIUM2_PACE,premium2Timing} from '../src/presentation/vfx/premium2Timing';
import {compileTimeline} from '../src/presentation/vfx/spellTimeline';
import {premium2Fixture} from './fixtures/premium2.fixture';
it('gives the new effect time to appear, contact and dissipate, retaining damage ordering',()=>{
 expect(resolutionTiming('arcane_chain',false).total).toBeGreaterThanOrEqual(2600);
 expect(resolutionTiming('archer_arrow',false).travel).toBe(400);
 const f=premium2Fixture('arcane_chain'),r=f.engine.dispatch(f.command);expect(r.ok).toBe(true);if(!r.ok)return;
 const t=compileTimeline(r.events,id=>id,false),impact=t.cues.find(c=>c.kind==='spellImpact')!;
 for(const cue of t.cues.filter(c=>c.kind==='event'&&c.event.type==='UNIT_DAMAGED'))expect(cue.at).toBe(impact.at);
 expect(t.duration-impact.at).toBeGreaterThanOrEqual(PREMIUM2_PACE.link);
 expect(resolutionTiming('arcane_chain',true).total).toBeLessThan(700);
});
it('leaves approved Glacial Storm and existing premium profiles unchanged',()=>{
 expect(premium2Timing('glacial_storm')).toBeNull();
 expect(resolutionProfile('glacial_storm')).toEqual({family:'arcane',cast:240,travel:0,aftermath:340,read:220});
 expect(resolutionProfile('fireball')).toEqual({family:'fire',cast:240,travel:320,aftermath:300,read:200});
});
