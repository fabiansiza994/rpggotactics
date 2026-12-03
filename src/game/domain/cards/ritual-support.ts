import type {GameContent} from '../content';
import type {GameState} from '../state';
import type {RuleContext} from '../context';
import type {CardDefinition,CardInstance} from './card';
import type {PendingCardChoice} from './card-choice';
import {ritualMatches,sharedRitual} from '../rituals/classification';
import {shuffleInPlace} from '../core/rng';
import {fail,OK,type RuleResult} from '../result';
export type RitualSupportMode='RITUAL'|'COMPONENT'|'RECOVER'|'ORACLE'|'PACT'|'RESONANCE';
const legal=(content:GameContent,c:CardInstance,mode:'RITUAL'|'COMPONENT'|'ANY')=>ritualMatches(content,c.cardId,mode);
function recoverable(s:Readonly<GameState>):CardInstance[]{
 const used=new Set([...s.player.hand,...s.player.deck,...(s.player.altar??[]),...(s.player.banished??[])].map(c=>c.uid));
 for(const u of s.units)if(u.hp>0&&u.summon?.ownerId===s.player.heroId){if(u.summon.sourceCardUid)used.add(u.summon.sourceCardUid);if(u.summon.recoveredCard)used.add(u.summon.recoveredCard.uid);}
 for(const n of Object.values(s.resonanceNetworks??{}))if(n.ownerId===s.player.heroId)for(const uid of n.usedCardUids)used.add(uid);
 return s.player.discard.filter(c=>!used.has(c.uid)&&s.player.discard.filter(x=>x.uid===c.uid).length===1);
}
export function supportCandidates(s:Readonly<GameState>,content:GameContent,def:CardDefinition):CardInstance[]{
 const mode=def.ritualSupport;if(!mode)return [];
 const deck=s.player.deck;
 if(mode==='RECOVER')return recoverable(s).filter(c=>legal(content,c,'ANY'));
 if(mode==='ORACLE')return deck.slice(0,5).filter(c=>legal(content,c,'ANY'));
 if(mode==='RESONANCE')return s.player.hand.filter(c=>c.cardId!==def.id&&legal(content,c,'ANY')&&deck.some(d=>sharedRitual(content,c.cardId,d.cardId)));
 if(mode==='PACT')return deck.filter(c=>legal(content,c,'RITUAL')&&deck.some(d=>d.uid!==c.uid&&legal(content,d,'COMPONENT')&&sharedRitual(content,c.cardId,d.cardId)));
 return deck.filter(c=>legal(content,c,mode));
}
export function supportAvailable(s:Readonly<GameState>,content:GameContent,def:CardDefinition):boolean{
 if(s.pileCounts)return s.ritualSupportLegal?.[def.id]??false;
 if(def.ritualSupport==='ORACLE')return true;
 return !!supportCandidates(s,content,def).length&&(def.ritualSupport!=='PACT'||s.player.hand.length>1);
}
const shuffle=(ctx:RuleContext)=>{shuffleInPlace(ctx.state,ctx.state.player.deck);ctx.emit({type:'DECK_SHUFFLED',ownerId:ctx.state.player.heroId});};
function reveal(ctx:RuleContext,c:CardInstance){ctx.emit({type:'RITUAL_CARD_REVEALED',ownerId:ctx.state.player.heroId,cardUid:c.uid,cardId:c.cardId});}
function take(ctx:RuleContext,c:CardInstance,from:'DECK'|'DISCARD'){
 const p=ctx.state.player,zone=from==='DECK'?p.deck:p.discard,index=zone.findIndex(x=>x.uid===c.uid);if(index<0)throw Error('Ritual selection no longer in zone');zone.splice(index,1);delete c.publicDiscard;delete c.ritualMaterialInvocationId;reveal(ctx,c);
 const to=ctx.state.deferredHandLimitRules!==1&&p.hand.length>=p.maxHandSize?'DISCARD':'HAND';ctx.emit({type:'CARD_TRANSFERRED',ownerId:p.heroId,from,to,cardUid:c.uid,cardId:c.cardId,public:true});
 if(to==='HAND'){p.hand.push(c);ctx.emit({type:'CARD_DRAWN',cardUid:c.uid,cardId:c.cardId});}else{c.publicDiscard=true;p.discard.push(c);ctx.emit({type:'CARD_DISCARDED',cardUid:c.uid,cardId:c.cardId,reason:'HAND_FULL'});}
}
function options(p:PendingCardChoice,cards:CardInstance[]){p.options=cards.slice().sort((a,b)=>a.cardId.localeCompare(b.cardId)||a.uid.localeCompare(b.uid)).map(c=>({uid:c.uid,card:{...c}}));}
export function beginRitualSupport(ctx:RuleContext,def:CardDefinition){
 const mode=def.ritualSupport!;
 const p:PendingCardChoice={kind:'RITUAL_SUPPORT',sourceCardId:def.id,options:[],allowKeep:mode==='ORACLE',ritualStage:mode==='PACT'?'DISCARD':mode==='RESONANCE'?'REVEAL':'TAKE'};
 ctx.state.player.pendingCardChoice=p;
 if(mode==='PACT')options(p,ctx.state.player.hand);
 else if(mode==='ORACLE'){p.ritualInspected=ctx.state.player.deck.slice(0,5).map(({uid,cardId})=>({uid,cardId}));options(p,supportCandidates(ctx.state,ctx.content,def));}
 else options(p,supportCandidates(ctx.state,ctx.content,def));
 if(!p.options.length&&mode!=='ORACLE'){if(mode!=='RECOVER')shuffle(ctx);delete ctx.state.player.pendingCardChoice;}
}
/** Every continuation revalidates real instances; commands are serialized by the authoritative engine/DO. */
export function resolveRitualSupport(ctx:RuleContext,uid:string|null):RuleResult{
 const p=ctx.state.player.pendingCardChoice!,def=ctx.content.cards[p.sourceCardId]!,mode=def.ritualSupport!;
 const finish=()=>{delete ctx.state.player.pendingCardChoice;if(p.sourceCardUid)ctx.emit({type:'CARD_RESOLVED',cardUid:p.sourceCardUid,cardId:p.sourceCardId});};
 const picked=p.options.find(x=>x.uid===uid)?.card;
 if(uid===null){if(mode!=='ORACLE'||!p.allowKeep)return fail('INVALID_TARGET','Debes elegir una carta válida.');shuffle(ctx);finish();return OK;}
 if(!picked)return fail('INVALID_TARGET','La carta no es elegible.');
 if(p.ritualStage==='DISCARD'){
  const c=ctx.state.player.hand.find(x=>x.uid===uid&&x.uid!==p.sourceCardUid);if(!c)return fail('INVALID_TARGET','El coste requiere otra carta de la mano.');
  ctx.state.player.hand=ctx.state.player.hand.filter(x=>x.uid!==uid);c.publicDiscard=true;ctx.state.player.discard.push(c);ctx.emit({type:'CARD_DISCARDED',cardUid:c.uid,cardId:c.cardId,reason:'EFFECT'});p.ritualStage='RITUAL';options(p,supportCandidates(ctx.state,ctx.content,def));return OK;
 }
 if(p.ritualStage==='REVEAL'){
  const c=ctx.state.player.hand.find(x=>x.uid===uid);if(!c||!supportCandidates(ctx.state,ctx.content,def).some(x=>x.uid===uid))return fail('INVALID_TARGET','Revela una carta ritual válida.');
  reveal(ctx,c);p.ritualAnchor=c.cardId;p.ritualStage='TAKE';options(p,ctx.state.player.deck.filter(x=>sharedRitual(ctx.content,c.cardId,x.cardId)));return OK;
 }
 const from=mode==='RECOVER'?'DISCARD':'DECK',zone=from==='DISCARD'?recoverable(ctx.state):ctx.state.player.deck,c=zone.find(x=>x.uid===uid);
 if(!c||!legal(ctx.content,c,mode==='RITUAL'||mode==='COMPONENT'?mode:'ANY'))return fail('INVALID_TARGET','La carta ya no es recuperable.');
 if(mode==='ORACLE'&&!ctx.state.player.deck.slice(0,5).some(x=>x.uid===uid))return fail('INVALID_TARGET','La carta no está entre las cinco inspeccionadas.');
 if((mode==='RESONANCE'||p.ritualStage==='COMPONENT')&&(!p.ritualAnchor||!sharedRitual(ctx.content,p.ritualAnchor,c.cardId)))return fail('INVALID_TARGET','Elige el mismo ritual.');
 if(p.ritualStage==='RITUAL'){
  if(!supportCandidates(ctx.state,ctx.content,def).some(x=>x.uid===uid))return fail('INVALID_TARGET','No existe una pareja ritual válida.');
  p.ritualAnchor=c.cardId;take(ctx,c,'DECK');p.ritualStage='COMPONENT';options(p,ctx.state.player.deck.filter(x=>legal(ctx.content,x,'COMPONENT')&&sharedRitual(ctx.content,c.cardId,x.cardId)));return OK;
 }
 take(ctx,c,from);if(mode!=='RECOVER')shuffle(ctx);finish();return OK;
}
