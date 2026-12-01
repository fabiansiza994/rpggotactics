import { summonAttackRange } from '../../../game/domain/summons/attack-range';
import {arcanePower,activePowerBonuses} from '../../../game/domain/combat/arcane-power';
import {effectiveMoveRange} from '../../../game/domain/board/occupancy';
import { useEffect, useRef } from 'react';
import type { GameContent, Unit, Pos } from '../../../game';
import { statusEffect } from '../../combat/statusPresentation';
import { STATUS_LABEL } from '../../assets/statusLabels';
import '../../../styles/unit-inspection.css';
import { summonCapacityOf } from '../../../game/domain/summons/summons';

/** Only occupied public board positions; targeting always keeps the existing input route. */
export function inspectedUnitAt(units:readonly Unit[], positions:readonly Pos[], targeting:boolean):Unit|null {
  if(targeting)return null;
  for(const pos of positions){const unit=units.find(u=>u.pos.x===pos.x&&u.pos.y===pos.y);if(unit && unit.kind!=='STRUCTURE')return unit;}
  return null;
}
const ROLES:Record<string,string>={SCOUT:'Explorador',SKIRMISHER:'Ataque y retirada',GUARD:'Guardián',RANGED:'Ataque a distancia',PRESSURE:'Presión cuerpo a cuerpo'};
export function UnitInspection({unit,content,units,round,powerRules,thunderRules,resonanceRules,onClose}:{resonanceRules?:1;powerRules?:1;thunderRules?:2;unit:Unit;content:GameContent;units?:readonly Unit[];round?:number;onClose():void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=dialog.current;if(el&&!el.open)el.showModal();return()=>el?.close();},[]);
  const moveBonus=unit.statuses.reduce((n,s)=>n+(content.statuses[s.id]?.summonMoveBonus??0),0);
  const hobble=unit.statuses.some(s=>s.id==='TURTLE_HOBBLE_1'||s.id==='TURTLE_HOBBLE_2');
  const effectiveMovement=effectiveMoveRange({content},unit,unit.moveRange+moveBonus);
  const summon=unit.kind==='SUMMON'?content.summons?.[unit.defId]:undefined;
  // Summon capacity is public (PvP rivals see Vínculo Prohibido's bonus too).
  const capacity=unit.kind==='HERO'?summonCapacityOf(content,unit):0, capacityUsed=(units??[]).reduce((n,u)=>n+(u.summon?.ownerId===unit.id?u.summon.capacityCost:0),0);
  return <dialog ref={dialog} className="unit-inspection" aria-label={`Información de ${unit.name}`} onCancel={e=>{e.preventDefault();onClose();}}>
    <header><div><small>{unit.faction==='PLAYER'?'Aliado':'Enemigo'}{summon?' · Invocación':''}</small><h2>{unit.name}</h2></div><button autoFocus type="button" aria-label="Cerrar información de unidad" onClick={onClose}>×</button></header>
    <dl><div><dt>Vida</dt><dd>{unit.hp} / {unit.maxHp} HP</dd></div>{summon&&<div><dt>Daño base</dt><dd>{summon.damage}</dd></div>}<div><dt>Movimiento</dt><dd>{hobble?`${effectiveMovement} (base ${unit.moveRange})`:<>{unit.moveRange}{moveBonus>0?` + ${moveBonus}`:''}</>}</dd></div><div><dt>Armadura</dt><dd>{unit.armor+unit.statuses.reduce((n,s)=>n+(content.statuses[s.id]?.armorBonus??0),0)}</dd></div>{unit.shield>0&&<div><dt>Escudo</dt><dd>{unit.shield}</dd></div>}{capacity>0&&<div><dt>Capacidad de invocación</dt><dd>{units?`${capacityUsed} / `:''}{capacity}{unit.summonCapacityBonus?` (+${unit.summonCapacityBonus} Vínculo Prohibido)`:''}</dd></div>}</dl>
    {unit.defId==='war_drake'&&unit.summon&&<p>Batir de Alas: {unit.summon.wingsReadyRound===undefined||(unit.summon.wingsReadyRound<=(round??unit.summon.lastActedRound))?'disponible':`disponible en ronda ${unit.summon.wingsReadyRound??unit.summon.readyRound}`}</p>}
    {summon&&<><p>{ROLES[summon.behavior??'']??'Invocación'}{` · Alcance ${summonAttackRange({units:units??[unit],resonanceRules},unit,summon)}`}</p><p className="unit-inspection-note">{unit.summon?.durationTurnsLeft!==undefined?`Turnos propios restantes: ${unit.summon.durationTurnsLeft}. Desaparece al agotarlos, morir o ser retirada.`:'Permanece hasta morir, ser retirado por un efecto o terminar el combate.'}</p></>}
    {powerRules===1&&<section aria-label="Potencia arcana"><h3>Potencia arcana +{arcanePower({arcanePowerRules:1,thunderIncarnationRules:thunderRules},content,unit)}/5</h3><p>Las bonificaciones conservan su alcance original: los efectos eléctricos o contra Presa solo aumentan sus impactos elegibles.</p>{activePowerBonuses(content,unit,{thunderIncarnationRules:thunderRules}).map((b,i)=><p key={`${b.id}-${i}`}>{content.statuses[b.id]?.name}: +{b.amount} · {b.turns} turno(s){b.conditional?' · Condicional':''}</p>)}</section>}
    {thunderRules===2&&unit.statuses.some(s=>s.id==='THUNDER_INCARNATION')&&<p>Bendición: +2 a tus ataques eléctricos, dentro de Potencia +5. Al inicio de tu turno, descarga 1 de daño a cada enemigo a 2 casillas o menos; no aumenta con Potencia.</p>}
    <h3>Estados activos</h3>{unit.statuses.length?<ul>{unit.statuses.map((status,i)=><li key={`${status.id}-${i}`}><strong>{STATUS_LABEL[status.id]}</strong> · {status.expiresAtCasterTurnStart ? 'Hasta el inicio del próximo turno del lanzador' : content.statuses[status.id]?.permanent ? 'Hasta que se retire' : `${status.turnsLeft} turno(s)`}<p>{statusEffect(content.statuses[status.id])}</p></li>)}</ul>:<p>Sin estados activos.</p>}
  </dialog>;
}
