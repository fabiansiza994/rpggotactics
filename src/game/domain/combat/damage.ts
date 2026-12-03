import {reflectSpectralLoss,ancestralUnitRemoved} from '../rituals/ancestral';
import { bankOfHero, seatOfHero } from '../team/team-state';
import { eliminateSeat } from '../team/team-outcome';
import {pruneScoutResources} from './scout-siege';
import {pruneLifeFeathers} from './raven';
import {pruneBloodTrails} from './blood-trail';
import {clearFrozenWorldTerrain} from '../terrain/terrain-rules';
import {createTerrain} from '../terrain/terrain-rules';
import {isStandable} from '../board/occupancy';
import {applyStatus, removeStatus} from '../statuses/status-rules';
import { behind, depthEnabled, type AttackKind } from './qa-depth';
import { unitById, areHostile } from '../board/occupancy';
import { terrainDefAt } from '../board/occupancy';
import type { RuleContext } from '../context';
import type { Unit } from '../entities/unit';
import type { DamageType } from './damage-types';
import { onUnitHit, turnKey } from './momentum';

export interface DamageResult {
  armorMitigated: number;
  shieldAbsorbed: number;
  hpLost: number;
  defeated: boolean;
}

/**
 * MVP damage model:
 *   afterArmor = max(0, amount - armor)
 *   shield absorbs first, the rest reduces HP.
 */
export function computeDamage(unit: Unit, amount: number): Omit<DamageResult, 'defeated'> {
  const afterArmor = Math.max(0, amount - unit.armor);
  const armorMitigated = amount - afterArmor;
  const shieldAbsorbed = Math.min(unit.shield, afterArmor);
  const hpLost = Math.min(unit.hp, afterArmor - shieldAbsorbed);
  return { armorMitigated, shieldAbsorbed, hpLost };
}

export function dealDamage(
  ctx: RuleContext,
  unit: Unit,
  amount: number,
  sourceId: string,
  damageType: DamageType,
  /** COUNTER = Riposte damage: never answered by another Riposte (no chains). PIERCING ignores armor. */
  attackKind?: AttackKind,
  directAttack?: 'DIRECT_MELEE' | 'DIRECT_RANGED',
  sourceElement?:'FIRE',
): DamageResult {
  if (!ctx.state.units.includes(unit) || amount <= 0) {
    return { armorMitigated: 0, shieldAbsorbed: 0, hpLost: 0, defeated: false };
  }
  const cover = (attackKind === 'RANGED' || attackKind === 'DIRECT_RANGED') ? (terrainDefAt(ctx, unit.pos)?.rangedReduction ?? 0) : 0;
  const direct = directAttack ?? (attackKind === 'DIRECT_MELEE' || attackKind === 'DIRECT_RANGED' ? attackKind : undefined);
  const attacker = unitById(ctx.state, sourceId);
  if (direct && attacker?.activeForm && areHostile(attacker, unit)) amount += ctx.content.transformations?.[attacker.activeForm]?.directDamageBonus ?? 0;
  if(unit.statuses.some(s=>s.id==='GLACIAL_REFLECTION') && attacker && areHostile(attacker,unit) && (direct==='DIRECT_RANGED'||attackKind==='RANGED')){
    const reduction=unit.statuses.find(s=>s.id==='GLACIAL_REFLECTION')?.power??2;
    removeStatus(ctx,unit,'GLACIAL_REFLECTION','CONSUMED');
    amount=Math.max(0,amount-reduction);
    if(isStandable(ctx,attacker.pos))createTerrain(ctx,attacker.pos,'ICE',1,unit.id);
  }
  const fireImpact=!!attacker&&areHostile(attacker,unit)&&(sourceElement==='FIRE'||((direct||attackKind==='RANGED')&&damageType==='FIRE'));
  if(fireImpact && unit.statuses.some(s=>s.id==='GLACIER_CLAW'))removeStatus(ctx,unit,'GLACIER_CLAW','FIRE');
  if(fireImpact && unit.defId==='snow_soldier'){
    const hpLost=unit.hp;unit.hp=0;
    ctx.emit({type:'UNIT_DAMAGED',unitId:unit.id,sourceId,damageType:'FIRE',pos:unit.pos,rawAmount:amount,armorMitigated:0,shieldAbsorbed:0,hpLost,hpAfter:0});
    reflectSpectralLoss(ctx,unit,hpLost);defeatUnit(ctx,unit,'FIRE');return {armorMitigated:0,shieldAbsorbed:0,hpLost,defeated:true};
  }
  const backstab = depthEnabled(ctx) && ctx.content.qaCombatDepth!.backstab &&
    !!direct &&
    attacker && areHostile(attacker, unit) && behind(attacker, unit) ? 1 : 0;
  const armorBonus=unit.statuses.reduce((n,s)=>n+(ctx.content.statuses[s.id]?.armorBonus??0),0);
  const ash = unit.statuses.find(status => status.id === 'ASH_MARK' && status.sourceId === attacker?.id);
  if (ash && direct && attacker && areHostile(attacker, unit)) { amount += 1; removeStatus(ctx, unit, 'ASH_MARK', 'CONSUMED'); }
  if (unit.statuses.some(status => status.id === 'LIGHT_PROTECTION') && amount - cover - ((attackKind === 'GROUND_HAZARD' || attackKind === 'PIERCING') ? 0 : unit.armor + armorBonus) > 0) {
    amount = Math.max(0, amount - 1);
    removeStatus(ctx, unit, 'LIGHT_PROTECTION', 'CONSUMED');
  }
  const result = computeDamage(
    attackKind === 'GROUND_HAZARD' || attackKind === 'PIERCING' ? { ...unit, armor: 0 } : {...unit,armor:unit.armor+armorBonus},
    Math.max(0, amount - cover),
  );
  if (backstab) {
    // +1 after armor/cover, still absorbed by shields. The base attack is otherwise unchanged.
    const extraShield = Math.min(Math.max(0, unit.shield - result.shieldAbsorbed), 1);
    result.shieldAbsorbed += extraShield;
    result.hpLost = Math.min(unit.hp, result.hpLost + 1 - extraShield);
    ctx.emit({ type: 'BACKSTAB', unitId: unit.id, sourceId, pos: unit.pos, bonus: 1 });
  }
  const inversion=unit.statuses.find(s=>ctx.content.statuses[s.id]?.damageToHealingCap);
  const incoming=Math.max(0,amount-cover-((attackKind==='GROUND_HAZARD'||attackKind==='PIERCING')?0:unit.armor+armorBonus))+(backstab?1:0);
  if(inversion && incoming>0 && inversion.lastTriggerTurn!==turnKey(ctx.state)) {
    inversion.lastTriggerTurn=turnKey(ctx.state);
    inversion.absorptionUsed=true;
    ctx.emit({type:'LEGENDARY_TRIGGER',unitId:unit.id,status:inversion.id,kind:'ABSORB',amount:incoming,pos:unit.pos});
    healUnit(ctx,unit,Math.min(incoming,ctx.content.statuses[inversion.id]!.damageToHealingCap!),sourceId);
    return {armorMitigated:result.armorMitigated,shieldAbsorbed:0,hpLost:0,defeated:false};
  }
  // Último Bastión: no hit (attack, multi-hit, collision, terrain, tick) goes below the floor.
  const floor = hpFloor(ctx, unit);
  if (floor > 0 && unit.hp - result.hpLost < floor) {
    const prevented = result.hpLost - Math.max(0, unit.hp - floor);
    result.hpLost -= prevented;
    if (prevented > 0) ctx.emit({ type: 'DEATH_PREVENTED', unitId: unit.id, sourceId, prevented, hpAfter: unit.hp - result.hpLost });
  }
  const hadShield = unit.shield > 0;
  unit.shield -= result.shieldAbsorbed;
  if(unit.shield===0)delete unit.shieldMaterial;
  unit.hp -= result.hpLost;

  ctx.emit({
    type: 'UNIT_DAMAGED',
    unitId: unit.id,
    sourceId,
    damageType,
    pos: unit.pos,
    rawAmount: amount,
    armorMitigated: result.armorMitigated,
    ...(cover > 0 ? { coverMitigated: Math.min(amount, cover) } : {}),
    shieldAbsorbed: result.shieldAbsorbed,
    hpLost: result.hpLost,
    hpAfter: unit.hp,
  });
  if (hadShield && unit.shield === 0) ctx.emit({ type: 'SHIELD_BROKEN', unitId: unit.id });

  reflectSpectralLoss(ctx,unit,result.hpLost);
  const defeated = unit.hp <= 0;
  if (defeated) defeatUnit(ctx, unit);
  else onUnitHit(ctx, unit, sourceId, result.shieldAbsorbed + result.hpLost, direct ?? attackKind, damageType);
  if (!defeated && result.hpLost > 0 && direct && attacker?.warriorPact && attacker.kind === 'HERO' && areHostile(attacker, unit) && unit.kind !== 'STRUCTURE')
    applyStatus(ctx, unit, 'BLEEDING', 2, unit.statuses.find(status => status.id === 'BLEEDING')?.sourceId ?? attacker.id);
  return { ...result, defeated };
}

/** Highest HP floor among the unit's statuses (0 = none). */
const hpFloor = (ctx: RuleContext, unit: Unit): number =>
  unit.statuses.reduce((n, s) => Math.max(n, ctx.content.statuses[s.id]?.hpFloor ?? 0), 0);

export function defeatUnit(ctx: RuleContext, unit: Unit, reason?:'DAMAGE'|'MELT'|'FIRE'): void {
  if(unit.defId==='snow_soldier'&&!reason)reason='DAMAGE';
  const { state } = ctx;
  if (!state.units.includes(unit)) return;
  // Capture the final authoritative tile before removal; never bind a replacement occupant.
  for(const glyph of state.glyphs??[])if(glyph.winterHeart?.targetId===unit.id)glyph.winterHeart.lastKnown={...unit.pos};
  if(state.glyphs)state.glyphs=state.glyphs.filter(g=>!g.winterHeart||g.ownerId!==unit.id);
  if (unit.summon) {
    const owner = state.units.find(owner => owner.id === unit.summon!.ownerId);
    if (owner && unit.summon.capacityGranted) {
      const before = (ctx.content.heroes[owner.defId]?.summonCapacity ?? 0) + (owner.summonCapacityBonus ?? 0);
      owner.summonCapacityBonus = Math.max(0, (owner.summonCapacityBonus ?? 0) - unit.summon.capacityGranted);
      ctx.emit({ type: 'SUMMON_CAPACITY_CHANGED', unitId: owner.id, from: before, to: (ctx.content.heroes[owner.defId]?.summonCapacity ?? 0) + owner.summonCapacityBonus, bonus: owner.summonCapacityBonus });
    }
    const bank = bankOfHero(state, unit.summon.ownerId);
    if (unit.summon.recoveredCard && bank) {
      const card = unit.summon.recoveredCard;
      card.publicDiscard = true;
      if (!bank.discard.some(copy => copy.uid === card.uid)) bank.discard.push(card);
    }
    if (unit.summon.sourceCardUid && ['chicken', 'fox', 'turtle', 'raven', 'wolf'].includes(unit.defId)) {
      const sources = state.deadSummonSources ??= [];
      if (!sources.some(source => source.cardUid === unit.summon!.sourceCardUid && source.ownerId === unit.summon!.ownerId))
        sources.push({ ownerId: unit.summon.ownerId, cardUid: unit.summon.sourceCardUid, summonId: unit.defId });
    }
  }
  state.units = state.units.filter((u) => u !== unit);
  ancestralUnitRemoved(ctx,unit);
  pruneBloodTrails(state);
  pruneLifeFeathers(state);pruneScoutResources(state);
  if(unit.statuses.some(s=>s.id==='ABSOLUTE_ZERO'))clearFrozenWorldTerrain(ctx,unit.id);
  state.intents = state.intents.filter((i) => i.enemyId !== unit.id);
  if (unit.faction === 'ENEMY') state.stats.enemiesDefeated += 1;
  ctx.emit({
    type: 'UNIT_DEFEATED',
    ...(reason?{reason}:{}),
    unitId: unit.id,
    faction: unit.faction,
    kind: unit.kind,
    pos: unit.pos,
  });
  // 2v2: the match continues, so a fallen champion leaves through the quiet seat elimination
  // (summons vanish with no death effects, sources or credit). 1v1/PvE keep the cascade.
  const seat = state.duel?.team && unit.kind === 'HERO' ? seatOfHero(state.duel.team, unit.id) : -1;
  if (seat >= 0) { eliminateSeat(ctx, seat, 'DEFEATED'); return; }
  for (const ally of [...state.units]) if (ally.summon?.ownerId === unit.id) defeatUnit(ctx, ally);
}

export function healUnit(ctx: RuleContext, unit: Unit, amount: number, sourceId: string): number {
  if (unit.defId === 'light_redemption_spirit') return 0;
  const healed = Math.max(0, Math.min(amount, unit.maxHp - unit.hp));
  if (healed === 0) return 0;
  unit.hp += healed;
  ctx.emit({ type: 'UNIT_HEALED', unitId: unit.id, sourceId, amount: healed, hpAfter: unit.hp });
  return healed;
}

/** Removes up to `amount` shield (Rompeguardia's shield break). Returns how much was removed. */
export function breakShield(ctx: RuleContext, unit: Unit, amount: number, sourceId: string): number {
  const removed = Math.min(unit.shield, Math.max(0, amount));
  if (removed === 0 || !ctx.state.units.includes(unit)) return 0;
  unit.shield -= removed;
  if(unit.shield===0)delete unit.shieldMaterial;
  ctx.emit({ type: 'SHIELD_SHATTERED', unitId: unit.id, sourceId, amount: removed, total: unit.shield });
  if (unit.shield === 0) ctx.emit({ type: 'SHIELD_BROKEN', unitId: unit.id });
  return removed;
}

/** Shields stack additively until they expire at the start of the owner's next turn. */
export function addShield(ctx: RuleContext, unit: Unit, amount: number, sourceId: string, material?: 'ICE'): void {
  if (amount <= 0) return;
  if(unit.shield<=0)delete unit.shieldMaterial;
  if(material==='ICE')unit.shieldMaterial='ICE';
  unit.shield += amount;
  ctx.emit({ type: 'SHIELD_GAINED', unitId: unit.id, sourceId, amount, total: unit.shield, ...(unit.shieldMaterial?{material:unit.shieldMaterial}:{}) });
}

export function expireShield(ctx: RuleContext, unit: Unit): void {
  if (unit.shield <= 0) return;
  const amount = unit.shield;
  unit.shield = 0;
  delete unit.shieldMaterial;
  ctx.emit({ type: 'SHIELD_EXPIRED', unitId: unit.id, amount });
}
