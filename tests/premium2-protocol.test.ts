import {expect,it} from 'vitest';
import {createDuel,applyDuel,duelView,validateLoadout} from '../src/game/pvp/duel';
import {createProfile,DEFAULT_CONTENT} from '../src/game';
import {teamFixture,bank,act,teamContent} from './team-battle.fixtures';
import {teamView} from '../src/game/team/team-battle';
it('accepts old explicit search and new automatic search against the same updated 1v1 authority',()=>{
 const load=validateLoadout(createProfile(DEFAULT_CONTENT),'mage',DEFAULT_CONTENT);
 for(const legacy of [false,true]){const s=createDuel([load,load],42);s.player.energy=10;s.player.hand=[{uid:'w',cardId:'winter_call'}];s.player.deck=[{uid:'first',cardId:'absolute_zero'},{uid:'second',cardId:'absolute_zero',twistedCurse:true}];s.duel!.other.hand=[];
 const result=applyDuel(s,legacy?{type:'SEARCH_SUMMON',cardUid:'w',choiceUid:'second'}:{type:'PLAY_CARD',cardUid:'w',target:null}),chosen=legacy?'second':'first';expect(result.state.player.hand.map(c=>c.uid)).toEqual([chosen]);
 const own=duelView(result.state,result.state.duel!.active);expect(own.player.hand[0]!.uid).toBe(chosen);expect(own.player.hand[0]!.unavailableThisTurn).toBe(true);
 const rival=duelView(result.state,result.state.duel!.active===0?1:0);expect(JSON.stringify(rival)).not.toContain(`"uid":"${chosen}"`);expect(rival.publicDiscardZones!.flatMap(z=>z.cards)).toContainEqual({uid:'w',cardId:'winter_call'});expect(rival.player.deck).toEqual([]);expect(rival.rngState).toBe(0);
 }
});
it('resolves automatic Winter Call in 2v2 and publishes only current public discard identities to four clients',()=>{
 const s=teamFixture(),seat=s.duel!.team!.active;for(let i=0;i<4;i++)bank(s,i).hand=[];
 bank(s,seat).energy=10;bank(s,seat).hand=[{uid:'w',cardId:'winter_call'}];bank(s,seat).deck=[{uid:'found',cardId:'absolute_zero',twistedCurse:true},{uid:'hidden-deck',cardId:'fireball'}];
 const r=act(s,seat,{type:'PLAY_CARD',cardUid:'w',target:null});expect(bank(r.state,seat).hand[0]!.uid).toBe('found');
 for(let viewer=0;viewer<4;viewer++){const v=teamView(r.state,viewer,teamContent);expect(v.publicDiscardZones!.flatMap(z=>z.cards)).toContainEqual({uid:'w',cardId:'winter_call'});expect(JSON.stringify(v.publicDiscardZones)).not.toMatch(/twistedCurse|hidden-deck|found/);expect(v.player.deck).toEqual([]);expect(v.rngState).toBe(0);}
});
