import {it,expect} from 'vitest';
import {GameEngine,DEFAULT_CONTENT,createProfile,createRun,ASCENT_CAMPAIGN} from '../src/game';
import {makeEngine,mutable,unit,p,setHand,ctxFor} from './helpers';
import {startFactionTurn} from '../src/game/domain/turn/turn-flow';
import {resolveGlyphs} from '../src/game/domain/combat/glyphs';
import {storyBattle,STORY_CONTENT,STORY_RULES_CURRENT} from '../src/game/run/story-rules';
import {CONTENT_RELEASE,supportsRoomRelease} from '../src/game/pvp/content-release';
const setup=()=>{const e=makeEngine({hero:{heroId:'mage',pos:p(1,2)},enemies:[{id:'orc',enemyId:'orc_warrior',pos:p(3,2)}]});mutable(e).player.energy=30;for(const u of mutable(e).units){u.hp=u.maxHp=100;u.armor=0;u.shield=0;}return e;};
const cast=(e:GameEngine,id:string,target:ReturnType<typeof p>|null=null)=>{const [uid]=setHand(e,[id]);expect(e.dispatch({type:'PLAY_CARD',cardUid:uid!,target}).ok).toBe(true);};
const duration=(e:GameEngine)=>unit(e,e.heroId).statuses.find(s=>s.id==='THUNDER_INCARNATION')?.turnsLeft;
it('incarnation counts cast turn plus six owner turns; rivals do not consume it and eighth turn expires before pulse',()=>{
 let e=setup();cast(e,'thunder_incarnation');expect(duration(e)).toBe(7);
 for(let i=1;i<=6;i++){startFactionTurn(ctxFor(e),'ENEMY');expect(duration(e)).toBe(8-i);startFactionTurn(ctxFor(e),'PLAYER');expect(duration(e)).toBe(7-i);if(i===3)e=GameEngine.fromSnapshot(JSON.parse(JSON.stringify(e.state)),DEFAULT_CONTENT,e.scenario);}
 expect(unit(e,'orc').hp).toBe(94);startFactionTurn(ctxFor(e),'PLAYER');expect(duration(e)).toBeUndefined();expect(unit(e,'orc').hp).toBe(94);
});
it('orb does two damage on each of two owner activations and retains its actual damage after reconnect',()=>{
 let e=setup();cast(e,'storm_orb',p(3,2));expect(e.state.glyphs?.[0]?.damage).toBe(2);resolveGlyphs(ctxFor(e),'ENEMY');expect(unit(e,'orc').hp).toBe(100);resolveGlyphs(ctxFor(e),'PLAYER');expect(unit(e,'orc').hp).toBe(98);e=GameEngine.fromSnapshot(JSON.parse(JSON.stringify(e.state)),DEFAULT_CONTENT,e.scenario);resolveGlyphs(ctxFor(e),'PLAYER');expect(unit(e,'orc').hp).toBe(96);expect(e.state.glyphs).toBeUndefined();
});
it('old online snapshots keep duration3 and orb1 for later casts without mutating the shared catalog',()=>{
 const original=setup(),s={...structuredClone(original.state),thunderBalanceRules:undefined};const e=GameEngine.fromSnapshot(s,DEFAULT_CONTENT,original.scenario);cast(e,'thunder_incarnation');expect(duration(e)).toBe(3);cast(e,'storm_orb',p(3,2));expect(e.state.glyphs?.[0]?.damage).toBe(1);expect(e.content.cards.thunder_incarnation!.rulesText).toContain('3 turnos propios');expect(e.content.cards.storm_orb!.rulesText).toContain('inflige 1 de daño');expect(DEFAULT_CONTENT.cards.thunder_incarnation!.rulesText).toContain('7 turnos propios');
});
it('previous Story admissions retain old balance; new admissions use the new marker and old clients cannot join new rooms',()=>{
 const profile=createProfile(STORY_CONTENT),run=createRun(ASCENT_CAMPAIGN,STORY_CONTENT,71,'mage');const old=storyBattle('ancestral-ritual-fix-1',profile,run,71),next=storyBattle(STORY_RULES_CURRENT,profile,run,71);expect(old.state.thunderBalanceRules).toBeUndefined();expect(old.content.cards.thunder_incarnation!.effects).toContainEqual({type:'APPLY_STATUS',status:'THUNDER_INCARNATION',duration:3,to:'CASTER'});expect(next.state.thunderBalanceRules).toBe(1);expect(supportsRoomRelease('ancestral-ritual-fix-1',CONTENT_RELEASE)).toBe(false);expect(supportsRoomRelease(CONTENT_RELEASE,'ancestral-ritual-fix-1')).toBe(true);
});

import {createDuel,applyDuel,duelView,validateLoadout} from '../src/game/pvp/duel';
it.each([true,false])('PvP authoritative casts and both client projections retain their admitted balance: new=%s',fresh=>{
 const profile=createProfile(DEFAULT_CONTENT),loadout=validateLoadout(profile,'mage');let s=createDuel([loadout,loadout],77);if(!fresh)delete s.thunderBalanceRules;s.player.energy=30;s.player.hand=[{uid:'inc',cardId:'thunder_incarnation'}];s=applyDuel(s,{type:'PLAY_CARD',cardUid:'inc',target:null}).state;const id=s.player.heroId;expect(s.units.find(u=>u.id===id)!.statuses.find(x=>x.id==='THUNDER_INCARNATION')?.turnsLeft).toBe(fresh?7:3);
 s.player.hand=[{uid:'orb',cardId:'storm_orb'}];const target=s.units.find(u=>u.id===id)!.pos;s=applyDuel(s,{type:'PLAY_CARD',cardUid:'orb',target}).state;expect(s.glyphs?.[0]?.damage).toBe(fresh?2:1);for(const seat of [0,1] as const){const view=duelView(JSON.parse(JSON.stringify(s)),seat);expect(view.thunderBalanceRules).toBe(fresh?1:undefined);expect(view.glyphs?.[0]?.damage).toBe(fresh?2:1);}
});
