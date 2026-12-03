import {incarnationBlessing} from './incarnation-state';
import type {GameContent} from '../content';
import type {GameState} from '../state';
import type {Unit} from '../entities/unit';
export const ARCANE_POWER_LIMIT=5;
export const ARCANE_POWER_RELEASE='arcane-power-1';
/** Snapshot admission marker: absent means the original unbounded rules. */
export const powerEnabled=(state:Pick<GameState,'arcanePowerRules'>)=>state.arcanePowerRules===1;
export function activePowerBonuses(content:GameContent,unit:Unit,state?:Pick<GameState,'thunderIncarnationRules'>){
 return unit.statuses.flatMap(s=>{const d=content.statuses[s.id];if(!d||s.turnsLeft<=0)return [];const blessing=s.id==='THUNDER_INCARNATION'&&state?incarnationBlessing(state,unit):0;const amount=(d.attackPerPower?Math.max(0,s.power??0):0)+blessing+Math.max(0,d.outgoingDamageBonus??0)+Math.max(0,d.electricalDamageBonus??0)+Math.max(0,d.nextElectricalDamage??0)+(unit.summon?Math.max(0,d.summonDamageBonus??0)+Math.max(0,d.summonPreyDamageBonus??0):0);return amount?[{id:s.id,amount,turns:s.turnsLeft,conditional:!!(blessing||d.electricalDamageBonus||d.nextElectricalDamage||d.summonPreyDamageBonus)}]:[];});
}
/** Public presentation of available attack buffs, conditional scopes remain unchanged. */
export function arcanePower(state:Pick<GameState,'arcanePowerRules'|'thunderIncarnationRules'>,content:GameContent,unit:Unit):number{
 return powerEnabled(state)&&unit.hp>0?Math.min(ARCANE_POWER_LIMIT,activePowerBonuses(content,unit,state).reduce((n,b)=>n+b.amount,0)):0;
}
export function cappedAttackBuffs(state:Pick<GameState,'arcanePowerRules'>,amount:number){return powerEnabled(state)?Math.min(ARCANE_POWER_LIMIT,amount):amount;}
