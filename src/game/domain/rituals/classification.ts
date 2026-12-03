import type {GameContent} from '../content';
import type {CardDefinition} from '../cards/card';
export type RitualMembership={groupId:string;groupName?:string;role:'RITUAL'|'COMPONENT'|'BOTH';requiredCopies?:number};
/** Data-driven altar membership and explicitly declared card rituals, never inferred from summon/transform. */
export function ritualMemberships(content:GameContent,cardId:string):RitualMembership[]{
 const card=content.cards[cardId];if(!card||card.ritualSupport)return [];
 if(card.universalRitualMaterial)return [...new Set([...Object.keys(content.rituals??{}),...Object.values(content.cards).flatMap(c=>(c.ritualMemberships??[]).filter(m=>m.role!=='RITUAL').map(m=>m.groupId))])].map(groupId=>({groupId,role:'COMPONENT' as const,requiredCopies:1}));
 const explicit=card.ritualMemberships??[];
 return [...explicit,...Object.values(content.rituals??{}).filter(r=>r.pieces.includes(cardId)&&!explicit.some(x=>x.groupId===r.id)).map(r=>({groupId:r.id,role:'COMPONENT' as const,requiredCopies:r.pieces.filter(id=>id===cardId).length}))];
}
export function ritualMatches(content:GameContent,cardId:string,role:'RITUAL'|'COMPONENT'|'ANY'='ANY'):boolean{return ritualMemberships(content,cardId).some(x=>role==='ANY'||role==='RITUAL'||x.role===role||x.role==='BOTH');}
export function sharedRitual(content:GameContent,a:string,b:string):boolean{const ids=new Set(ritualMemberships(content,a).map(x=>x.groupId));return ritualMemberships(content,b).some(x=>ids.has(x.groupId));}
export const isRitualSupport=(card:CardDefinition)=>!!card.ritualSupport;
