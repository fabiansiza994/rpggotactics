/** Cosmetic inventory decisions. Never used by the combat engine or online admission. */
import type {GameEvent} from '../../game';
export type PixelBank='chain'|'mantle'|'frost'|'shell'|'snow'|'shatter'|'flow'|'smoke'|'heal'|'bond'|'blood'|'feral'|'iron'|'rope'|'roots'|'arrow'|'heart';
export type PixelRecipe={bank:PixelBank;mode:'area'|'shroud'|'burst'|'path'|'link'|'birth';damage?:boolean;size?:number};
export const PREMIUM2_RECIPES:Readonly<Record<string,PixelRecipe>>={
 winter_onset:{bank:'snow',mode:'shroud'},frozen_step:{bank:'flow',mode:'path'},
 sudden_frost:{bank:'frost',mode:'area'},slippery_ground:{bank:'flow',mode:'path'},
 shatter_ice:{bank:'shatter',mode:'burst'},frost_mantle:{bank:'mantle',mode:'shroud',size:1.35},
 ice_prison:{bank:'shell',mode:'shroud'},arcane_skating:{bank:'flow',mode:'shroud'},
 permafrost:{bank:'frost',mode:'shroud'},glacial_reflection:{bank:'shell',mode:'shroud'},
 winter_domain:{bank:'frost',mode:'area'},absolute_zero:{bank:'snow',mode:'shroud',size:2.3},
 snow_soldier:{bank:'snow',mode:'birth'},snow_war:{bank:'snow',mode:'shroud'},
 winter_call:{bank:'snow',mode:'shroud'},
 arcane_chain:{bank:'chain',mode:'link',damage:true},mirror_step:{bank:'bond',mode:'shroud'},
 binder_strike:{bank:'bond',mode:'link',damage:true},binding_ward:{bank:'bond',mode:'shroud'},
 forbidden_bond:{bank:'blood',mode:'shroud'},alpha_instinct:{bank:'feral',mode:'shroud'},
 pack_call:{bank:'feral',mode:'shroud'},pack_tracking:{bank:'feral',mode:'shroud'},
 bond_sacrifice:{bank:'blood',mode:'shroud'},
 guard_breaker:{bank:'iron',mode:'burst',damage:true},forge_strike:{bank:'iron',mode:'burst',damage:true},
 smoke_bomb:{bank:'smoke',mode:'area',size:1.65},grappling_hook:{bank:'rope',mode:'link'},
 counterweight_rope:{bank:'rope',mode:'link'},field_ration:{bank:'heal',mode:'shroud'},first_aid:{bank:'heal',mode:'shroud'},
 bramble_trap:{bank:'roots',mode:'burst'},hunters_snare:{bank:'roots',mode:'burst'},hunters_net:{bank:'roots',mode:'shroud'},
};
export const PREMIUM2_ARROWS=new Set(['archer_shot','true_shot','piercing_arrow','heart_shot','executioner_arrow','ice_arrow','pinning_arrow','fire_arrow','smoke_arrow','poison_arrow','rebound_arrow','tracking_arrow','stalker_heart','deflecting_arrow']);
/** Late damage retains its own card identity even when visual keys are shared. */
export function pixelBatch(events:readonly GameEvent[]):Map<GameEvent,PixelRecipe>{
 const result=new Map<GameEvent,PixelRecipe>();
 for(let i=0;i<events.length;i++){
  const cast=events[i]!;if(cast.type!=='CARD_PLAYED'||cast.cardId==='glacial_storm')continue;
  const recipe=PREMIUM2_RECIPES[cast.cardId];if(!recipe)continue;result.set(cast,recipe);
  for(let j=i+1;j<events.length;j++){
   const e=events[j]!;if(e.type==='CARD_RESOLVED'||e.type==='CARD_PLAYED')break;
   if(e.type==='UNIT_DAMAGED'&&e.sourceId===cast.casterId)result.set(e,recipe);
  }
 }
 return result;
}
export function pixelBanks(events:readonly GameEvent[]):PixelBank[]{
 const banks=new Set<PixelBank>();
 for(const e of events){
  if(e.type==='CARD_PLAYED'){
   const r=PREMIUM2_RECIPES[e.cardId];if(r){banks.add(r.bank);if(r.bank==='bond')banks.add('blood');if(r.bank==='chain')banks.add('iron');}
   if(PREMIUM2_ARROWS.has(e.cardId)){banks.add('arrow');banks.add(e.cardId==='ice_arrow'?'shatter':e.cardId==='poison_arrow'?'feral':e.cardId==='smoke_arrow'?'smoke':e.cardId==='fire_arrow'?'iron':e.cardId==='heart_shot'?'blood':'iron');}
  }
  if(e.type==='WINTER_PULSE'||e.type==='SNOWBALL_FIRED')banks.add('snow');
  if((e.type==='TRAP_PLACED'||e.type==='TRAP_TRIGGERED')&&e.kind!=='lightning_wall')banks.add('roots');
 }
 return [...banks];
}
