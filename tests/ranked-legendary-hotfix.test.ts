import {it,expect} from 'vitest';
import {memoryD1,addAccount} from './support/d1';
import {botSettlementStatements,botRewardPreview,botResult} from '../server/src/rankedBots';
import {rankedResultStatements} from '../server/src/rankedResults';
import {BOT_POLICY,botIdentity} from '../src/game/ai/ranked-bot-policy';
import {legendaryRewardPolicy} from '../server/src/rankedLegendary';
import {DEFAULT_CONTENT} from '../src/game';
import {createLegendaryDuel,applyLegendaryTurn} from '../src/game/legendary/combat';
import {applyDuel,duelView} from '../src/game/pvp/duel';
import {compileTimeline} from '../src/presentation/vfx/spellTimeline';
import type {BossId} from '../src/game/legendary/definitions';
const now=1800000000000;
function setup(){const db=memoryD1({bots:true}),{id}=addAccount(db,'hotfix_qa');return {db,id};}
async function settle(db:ReturnType<typeof memoryD1>,id:number,key:string,boss?:BossId,forged=false,outcome:'WIN'|'LOSS'|'ABANDON'='WIN'){
 const normal=botIdentity(key,0,7),bot={...normal,...(boss?{legendaryBoss:boss,heroId:boss,deckVersion:'ranked-legendary-1'}:{})};
 db.sql.prepare('INSERT OR IGNORE INTO tactics_ranked_bot_encounters(match_id,user_id,room_code,bot_json,policy_json,hero_id,created_at) VALUES(?,?,?,?,?,?,?)').run(key,id,key,JSON.stringify(forged?normal:bot),'{}','mage',now);
 await db.batch(botSettlementStatements(db,{matchId:key,userId:id,heroId:'mage',bot,outcome,now,valid:true,policy:boss?legendaryRewardPolicy():BOT_POLICY}));
 return botResult(db,key,boss?14:10);
}
it('normal wins keep cap; each boss grants14 after exhausted cap without consuming it; retries are exactly once',async()=>{
 const {db,id}=setup();for(let i=0;i<3;i++)expect((await settle(db,id,'normal'+i))!.rpDelta).toBe(10);
 expect((await settle(db,id,'capped'))!.rpDelta).toBe(0);
 for(const boss of ['ogre_king','abyss_phantom'] as const){expect((await settle(db,id,boss,boss))!.rpDelta).toBe(14);expect((await settle(db,id,boss,boss))!.rpDelta).toBe(14);}
 expect((await botRewardPreview(db,id,58,now)).rpDelta).toBe(0);
 expect(db.sql.prepare('SELECT rp FROM tactics_ranked_players WHERE user_id=?').get(id)!.rp).toBe(58);
 expect(db.sql.prepare('SELECT count(*) n FROM tactics_ranked_bot_results').get()!.n).toBe(6);
});
for(const boss of ['ogre_king','abyss_phantom'] as const){
 it(boss+' rewards do not reduce a fresh normal bot quota and preserve loss/abandon0',async()=>{const {db,id}=setup();expect((await settle(db,id,'boss',boss))!.rpDelta).toBe(14);for(let i=0;i<3;i++)expect((await settle(db,id,'n'+i))!.rpDelta).toBe(10);expect((await settle(db,id,'loss',boss,false,'LOSS'))!.rpDelta).toBe(0);expect((await settle(db,id,'abandon',boss,false,'ABANDON'))!.rpDelta).toBe(0);});
 it(boss+' cannot be forged through settlement arguments',async()=>{const {db,id}=setup();for(let i=0;i<3;i++)await settle(db,id,'n'+i);expect((await settle(db,id,'fake',boss,true))!.rpDelta).toBe(0);});
}
it('legendary reward crosses299 without human-promotion cap and normal bot still cannot',async()=>{const {db,id}=setup();db.sql.prepare("INSERT INTO tactics_ranked_players(user_id,season_id,rp,updated_at) VALUES(?,?,299,?)").run(id,'preseason_0',now);expect((await settle(db,id,'normal'))!.rpDelta).toBe(0);expect((await settle(db,id,'phantom','abyss_phantom'))!.rpDelta).toBe(14);expect((await botResult(db,'phantom',14))!.restrictions).not.toContain('El ascenso de rango requiere victoria humana');});
function game(boss:BossId){for(let seed=1;seed<100;seed++){const g=createLegendaryDuel({heroId:'mage',cards:DEFAULT_CONTENT.heroes.mage!.deck},boss,0,seed,DEFAULT_CONTENT);if(g.duel!.active===1){g.units.find(u=>u.id==='champion-a')!.pos={x:2,y:2};g.units.find(u=>u.id==='champion-b')!.pos={x:5,y:2};return g;}}throw Error('seed');}
for(const boss of ['ogre_king','abyss_phantom'] as const){
 it(boss+' prepares and hits before returning control, replays deterministically and leaves no pending charge',()=>{const g=game(boss),a=applyLegendaryTurn(g,DEFAULT_CONTENT),again=applyLegendaryTurn(JSON.parse(JSON.stringify(g)),DEFAULT_CONTENT);expect(a).toEqual(again);expect(a.state.duel!.active).toBe(0);expect(a.state.legendary!.announced).toBeUndefined();const hit=a.events.find(e=>e.type==='UNIT_DAMAGED'&&e.unitId==='champion-a');expect(hit).toBeDefined();expect(a.events.filter(e=>e.type==='UNIT_DAMAGED'&&e.unitId==='champion-a')).toHaveLength(1);expect(a.events.some(e=>e.type==='LEGENDARY_ABILITY'&&e.stage==='ANNOUNCE')).toBe(false);const timeline=compileTimeline(a.events,()=>'',false),prep=timeline.cues.find(c=>c.key==='legendary-prepare')!,impact=timeline.cues.find(c=>c.key==='legendary-impact')!;expect(impact.at-prep.at).toBe(600);const damage=timeline.cues.find(c=>c.event===hit)!;expect(damage.at).toBeGreaterThanOrEqual(impact.at);expect(duelView(a.state,0,DEFAULT_CONTENT).legendary).toEqual(a.state.legendary);expect(()=>applyLegendaryTurn(a.state,DEFAULT_CONTENT)).toThrow();});
 it(boss+' respects blocked line of sight',()=>{const g=game(boss);g.obstacles.push({id:'wall',defId:'pillar',pos:{x:4,y:2},turnsLeft:null});const a=applyLegendaryTurn(g,DEFAULT_CONTENT);expect(a.events.some(e=>e.type==='UNIT_DAMAGED'&&e.unitId==='champion-a')).toBe(false);if(boss==='ogre_king')expect(a.state.units.find(u=>u.id==='champion-b')!.pos.x).toBeGreaterThanOrEqual(5);});
 it(boss+' completes bounded battle without pending states or duplicated boss actions',()=>{let g=game(boss);for(let i=0;i<100&&!g.outcome;i++){if(g.duel!.active===1){g=applyLegendaryTurn(g,DEFAULT_CONTENT).state;expect(g.legendary!.announced).toBeUndefined();}else{let next;for(let n=0;n<12;n++){next=applyDuel(g,{type:'END_TURN',...(g.player.hand.length>(g.player.handSize??g.player.maxHandSize)?{discardUid:g.player.hand[0]!.uid}:{})},DEFAULT_CONTENT);g=next.state;if(Number(g.duel!.active)===1||g.outcome)break;}}}expect(g.outcome).not.toBeNull();});
}

it('human rewards remain20/-12 after capped bot wins and legendary wins; replay cannot duplicate',async()=>{const {db,id}=setup(),other=addAccount(db,'human_rival').id;for(let i=0;i<3;i++)await settle(db,id,'n'+i);await settle(db,id,'legend','ogre_king');db.sql.prepare("INSERT INTO tactics_ranked_players(user_id,season_id,rp,updated_at) VALUES(?,?,100,?)").run(other,'preseason_0',now);const m={matchId:'human',players:[id,other] as [number,number],winner:id,reason:'HERO_DEFEATED',finishedAt:now+1};await db.batch(rankedResultStatements(db,m));await db.batch(rankedResultStatements(db,m));expect(db.sql.prepare('SELECT rp_delta FROM tactics_ranked_results WHERE match_id=? AND user_id=?').get('human',id)!.rp_delta).toBe(20);expect(db.sql.prepare('SELECT rp_delta FROM tactics_ranked_results WHERE match_id=? AND user_id=?').get('human',other)!.rp_delta).toBe(-12);expect(db.sql.prepare('SELECT rp FROM tactics_ranked_players WHERE user_id=?').get(id)!.rp).toBe(64);});
it('new ogre axe and stomp resolve once before player control with600ms anticipation',()=>{for(const stomp of [false,true]){const g=game('ogre_king');g.units.find(u=>u.id==='champion-b')!.pos={x:3,y:2};if(stomp){const target=structuredClone(g.units.find(u=>u.id==='champion-a')!);target.id='ally';target.kind='SUMMON';target.pos={x:3,y:3};g.units.push(target);}const a=applyLegendaryTurn(g,DEFAULT_CONTENT),ability=stomp?'KING_STOMP':'BRUTAL_AXE';expect(a.events.filter(e=>e.type==='LEGENDARY_ABILITY'&&e.ability===ability&&e.stage==='EXECUTE')).toHaveLength(1);expect(a.events.filter(e=>e.type==='UNIT_DAMAGED'&&e.unitId==='champion-a')).toHaveLength(1);expect(a.state.duel!.active).toBe(0);expect(a.state.legendary!.announced).toBeUndefined();}});
it('new phantom phase and relocation retain valid geometry and no delayed spell',()=>{const g=game('abyss_phantom');const boss=g.units.find(u=>u.id==='champion-b')!;boss.pos={x:3,y:2};boss.hp=10;const a=applyLegendaryTurn(g,DEFAULT_CONTENT);expect(a.state.legendary!.phase).toBe(2);expect(a.events.some(e=>e.type==='LEGENDARY_ABILITY'&&e.stage==='PHASE')).toBe(true);expect(a.events.some(e=>e.type==='UNIT_TELEPORTED')).toBe(true);expect(a.state.legendary!.announced).toBeUndefined();expect(a.state.duel!.active).toBe(0);});
