import {turnKey} from '../combat/momentum';
import { isMinorNegativeStatus } from './minor-statuses';
import {pruneScoutResources} from '../combat/scout-siege';
import {pruneLifeFeathers} from '../combat/raven';
import {pruneBloodTrails} from '../combat/blood-trail';
import {clearFrozenWorldTerrain} from '../terrain/terrain-rules';
import { dealDamage } from '../combat/damage';
import type { RuleContext } from '../context';
import type { Unit } from '../entities/unit';
import { isSourcedStatus, type StatusId, type StatusTiming } from './status';

export function applyStatus(
  ctx: RuleContext,
  unit: Unit,
  statusId: StatusId,
  duration: number,
  sourceId: string,
  /** Sourced statuses: these units keep their instance from the same source (one multi-target effect). */
  keep?: readonly Unit[],
): void {
  if (duration <= 0 || !ctx.state.units.includes(unit)) return;
  if (isMinorNegativeStatus(statusId) && unit.statuses.some(status => status.id === 'LIGHT_VIGIL')) {
    removeStatus(ctx, unit, 'LIGHT_VIGIL', 'CONSUMED');
    return;
  }
  const def = ctx.content.statuses[statusId];
  const sourced = isSourcedStatus(def);
  if (sourced)
    for (const other of ctx.state.units)
      if (other !== unit && !keep?.includes(other) && other.statuses.some((s) => s.id === statusId && s.sourceId === sourceId))
        removeStatus(ctx, other, statusId, 'CONSUMED');
  const existing = unit.statuses.find((s) => s.id === statusId);
  if (existing) {
    if (def.stacking === 'IGNORE') return;
    existing.turnsLeft =
      def.stacking === 'EXTEND'
        ? existing.turnsLeft + duration
        : Math.max(existing.turnsLeft, duration);
    // A counted trigger is re-armed by a new application (never above its charges).
    if (def.onFormChange) existing.charges = def.onFormChange.charges;
  } else {
    unit.statuses.push({ id: statusId, turnsLeft: duration, ...(def.onFormChange ? { charges: def.onFormChange.charges } : {}) });
  }
  // A unit only has hostile champions as possible markers: the latest one owns the mark.
  if (sourced) unit.statuses.find((s) => s.id === statusId)!.sourceId = sourceId;
  if (statusId === 'BLEEDING') { unit.statuses.find(s => s.id === statusId)!.sourceId = sourceId; pruneBloodTrails(ctx.state); }
  if(statusId==='ABSOLUTE_ZERO')unit.statuses.find(s=>s.id===statusId)!.worldInstanceId??=`world-${ctx.state.nextId++}`;
  if(statusId==='WINTER_ONSET'){
    const world=unit.statuses.find(s=>s.id==='ABSOLUTE_ZERO'&&s.turnsLeft>0);
    if(!world){removeStatus(ctx,unit,statusId,'CONSUMED');return;}
    world.worldInstanceId??=`world-${ctx.state.nextId++}`;
    unit.statuses.find(s=>s.id===statusId)!.linkedWorldInstanceId=world.worldInstanceId;
  }
  const turnsLeft = unit.statuses.find((s) => s.id === statusId)?.turnsLeft ?? duration;
  ctx.emit({ type: 'STATUS_APPLIED', unitId: unit.id, status: statusId, turnsLeft, sourceId });
}

export function removeStatus(
  ctx: RuleContext,
  unit: Unit,
  statusId: StatusId,
  reason: 'EXPIRED' | 'CLEANSED' | 'CONSUMED' | 'FIRE',
): void {
  const removed=unit.statuses.find(s=>s.id===statusId);if(removed&&ctx.content.statuses[statusId]?.maxHpPerPower){const oldMax=unit.maxHp;unit.maxHp=Math.max(1,unit.maxHp-(removed.power??0));unit.hp=Math.min(unit.hp,unit.maxHp);ctx.emit({type:'UNIT_MAX_HP_CHANGED',unitId:unit.id,from:oldMax,to:unit.maxHp,hpAfter:unit.hp});}
  const before = unit.statuses.length;
  unit.statuses = unit.statuses.filter((s) => s.id !== statusId);
  if (unit.statuses.length !== before) {
    if(statusId==='BLEEDING')pruneBloodTrails(ctx.state);
    if(statusId==='ABSOLUTE_ZERO'){clearFrozenWorldTerrain(ctx,unit.id);removeStatus(ctx,unit,'WINTER_ONSET','EXPIRED');}
    ctx.emit({ type: 'STATUS_REMOVED', unitId: unit.id, status: statusId, reason });
  }
}

/** Removes every negative status. Returns how many were removed. */
export function cleanseUnit(ctx: RuleContext, unit: Unit): number {
  const negatives = unit.statuses.filter((s) => ctx.content.statuses[s.id].negative&&ctx.content.statuses[s.id].cleansable!==false);
  for (const s of negatives) removeStatus(ctx, unit, s.id, 'CLEANSED');
  return negatives.length;
}

/** Fire per-turn status effects (e.g. BURNING damage) for the given timing. */
export function tickStatuses(ctx: RuleContext, unit: Unit, timing: StatusTiming): void {
  for (const instance of [...unit.statuses]) {
    const def = ctx.content.statuses[instance.id];
    if (def.tick !== timing || !def.tickDamage) continue;
    if (!ctx.state.units.includes(unit)) return;
    if(ctx.state.ancestralRules===2&&instance.id==='POISONED'&&instance.permanent){const key=turnKey(ctx.state);if(instance.lastTriggerTurn===key)continue;instance.lastTriggerTurn=key;}
    // Both burns share one fire tick; the dragon never amplifies an existing burn.
    if(instance.id==='DRAKE_BURN' && unit.statuses.some(s=>s.id==='BURNING')){removeStatus(ctx,unit,'DRAKE_BURN','CONSUMED');continue;}
    dealDamage(ctx, unit, def.tickDamage, `status:${def.id}`, def.tickDamageType ?? 'PHYSICAL', def.tickIgnoresArmor ? 'PIERCING' : undefined);
    if(instance.id==='DRAKE_BURN')removeStatus(ctx,unit,'DRAKE_BURN','CONSUMED');
  }
}

/** Called at the end of the owner's turn: durations go down, expired statuses are removed. */
export function decrementStatuses(ctx: RuleContext, unit: Unit): void {
  pruneBloodTrails(ctx.state);
  pruneLifeFeathers(ctx.state);pruneScoutResources(ctx.state);
  for (const instance of [...unit.statuses]) {
    const def = ctx.content.statuses[instance.id];
    if (instance.id==='DRAKE_BURN')continue;
    if (instance.expiresAtCasterTurnStart || def.ownerStartLifetime || def.expiresAtOwnerTurnStart || def.permanent || instance.permanent || def.summonActivationClock) continue;
    instance.turnsLeft -= 1;
    if (instance.turnsLeft <= 0) removeStatus(ctx, unit, instance.id, 'EXPIRED');
  }
}

/** Start of the owner's turn: statuses that only cover the opponent's turn (Riposte) end here. */
export function expireTurnStartStatuses(ctx: RuleContext, unit: Unit): void {
  for (const instance of [...unit.statuses]) {
    const def=ctx.content.statuses[instance.id];
    if(def.ownerStartLifetime) {
      instance.turnsLeft-=1;
      if(instance.turnsLeft<=0) removeStatus(ctx,unit,instance.id,'EXPIRED');
      else { delete instance.discountUsed; delete instance.stepUsed; delete instance.stepReady; }
    } else if (def.expiresAtOwnerTurnStart) removeStatus(ctx, unit, instance.id, 'EXPIRED');
  }
}
