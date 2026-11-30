import {DEFAULT_CONTENT,GameEngine,type ScenarioDef,type GameState,type Command,type Pos} from '../../src/game';
import {withArcher} from '../../src/game/data/archer';
import {withShapeshifterRelease} from '../../src/game/data/shapeshifter-release';
import {PREMIUM2_RECIPES,PREMIUM2_ARROWS} from '../../src/presentation/vfx/premium2Recipes';
export const PREMIUM2_CONTENT=withShapeshifterRelease(withArcher(DEFAULT_CONTENT));
export const PREMIUM2_CARDS=[...Object.keys(PREMIUM2_RECIPES),...PREMIUM2_ARROWS,'eternal_winter_heart'].filter(id=>!!PREMIUM2_CONTENT.cards[id]);
export function premium2Fixture(id:string,near=false){
 const card=PREMIUM2_CONTENT.cards[id]!,heroId=card.heroId??'mage';
 const scenario:ScenarioDef={id:`vfx2_${id}`,name:card.name,description:'Local visual review; no progress',layout:Array(5).fill('.......'),legend:{'.':{}},hero:{heroId,pos:{x:2,y:2}},enemies:[{id:'target-a',enemyId:'orc_warrior',pos:{x:3,y:2}},{id:'target-b',enemyId:'orc_warrior',pos:{x:5,y:2}}],structures:[],waves:[],objectives:[{type:'ELIMINATE_ALL'}],defaultSeed:42};
 const state=structuredClone(new GameEngine(scenario,PREMIUM2_CONTENT,42).state) as GameState;
 state.player.energy=30;state.player.hand=[{uid:'vfx2-card',cardId:id}];
 state.player.deck=[{uid:'search-fox',cardId:'summon_fox'},{uid:'search-ice',cardId:'frost_mantle'},{uid:'search-pact',cardId:'binding_ward'}];
 const hero=state.units.find(u=>u.id===state.player.heroId)!;hero.hp=Math.min(10,hero.maxHp);hero.shield=0;
 if(hero.momentum)hero.momentum.value=hero.momentum.max;if(hero.focus)hero.focus.value=hero.focus.max;
 if(id==='winter_onset')hero.statuses.push({id:'ABSOLUTE_ZERO',turnsLeft:10,sourceId:hero.id});
 for(const u of state.units)if(u.faction==='ENEMY'){u.hp=u.maxHp=40;u.armor=0;u.moveRange=0;}
 if(heroId==='summoner'){
  const fox={...structuredClone(state.units.find(u=>u.id==='target-a')!),id:'ally-fox',defId:'fox',name:'Zorro',faction:'PLAYER' as const,kind:'SUMMON' as const,pos:{x:3,y:1},hp:5,maxHp:8,statuses:[],summon:{ownerId:hero.id,capacityCost:1,lastActedRound:0,readyRound:1}};
  state.units.push(fox);
 }
 if(id==='shatter_ice')for(const tile of state.board.tiles){tile.terrain='ICE';tile.baseTerrain='NORMAL';tile.terrainTurnsLeft=2;tile.terrainOwnerId=hero.id;}
 if(id==='tracking_arrow')for(const u of state.units)if(u.faction==='ENEMY')u.statuses.push({id:'PREY',turnsLeft:2,sourceId:hero.id});
 if(typeof card.deckSearch==='object')state.player.deck.push({uid:'search-specific',cardId:card.deckSearch.targetCardId});
 const e=GameEngine.fromSnapshot(state,PREMIUM2_CONTENT,scenario);
 if(card.deckSearch&&id!=='winter_call'){
  const choice=typeof card.deckSearch==='object'?'search-specific':'search-fox';
  const command:Command={type:'SEARCH_SUMMON',cardUid:'vfx2-card',choiceUid:choice};
  const candidate=GameEngine.fromSnapshot(structuredClone(state),PREMIUM2_CONTENT,scenario),r=candidate.dispatch(command);
  return {engine:e,state,scenario,command,events:r.ok?r.events:[]};
 }
 const targets=e.getValidTargets('vfx2-card');
 const preferred:Pos[]=near?[{x:3,y:2},{x:5,y:2}]:[{x:5,y:2},{x:3,y:2},{x:4,y:2},{x:3,y:1}];
 const ordered=card.targeting.type==='SELF'?[null]:[...preferred.filter(p=>targets.some(t=>t.x===p.x&&t.y===p.y)),...targets];
 let command:Command={type:'PLAY_CARD',cardUid:'vfx2-card',target:ordered[0]??null};
 for(const target of ordered){const candidate=GameEngine.fromSnapshot(structuredClone(state),PREMIUM2_CONTENT,scenario),cmd:Command={type:'PLAY_CARD',cardUid:'vfx2-card',target};const result=candidate.dispatch(cmd);if(result.ok){command=cmd;return {engine:e,state,scenario,command,events:result.events};}}
 return {engine:e,state,scenario,command,events:[]};
}
