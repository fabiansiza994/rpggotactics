import {ritualMemberships} from '../../../game/domain/rituals/classification';
import { useEffect, useRef, useState } from 'react';
import type { GameEngine, GameState } from '../../../game';
import { useBattleStore } from '../../store/battleStore';
import { SpellArt } from './SpellArt';
import '../../../styles/summon-search.css';

/** A confirmed cast's private choice survives refresh/reconnect in authoritative state. */
export function PendingCardChoiceDialog({ state, engine }: { state: Readonly<GameState>; engine: GameEngine }) {
  const pending = state.player.pendingCardChoice;
  const [selection,setSelection]=useState<{key:string;uid:string}|null>(null);
  const selectionKey=pending?`${pending.sourceCardUid}:${pending.ritualStage}:${pending.options.map(o=>o.uid).join(',')}`:'';
  const submit = useBattleStore(s => s.resolveCardChoice);
  const busy = useBattleStore(s => s.playbackBusy || s.introLocked);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (pending && state.phase === 'PLAYER' && !(pending.kind === 'INSPECT_TOP' && busy)) { if (!ref.current?.open) ref.current?.showModal(); }
    else ref.current?.close();
  }, [pending, state.phase, busy]);
  if (!pending) return null;
  const displayOptions:typeof pending.options=pending.ritualInspected?.map(card=>({uid:card.uid,card}))??pending.options;
  return <dialog ref={ref} className="summon-search" data-ritual-support={pending.kind==='RITUAL_SUPPORT'||undefined} aria-labelledby="pending-choice-title" onCancel={event => {event.preventDefault();if(pending.kind==='INSPECT_TOP'&&!busy)submit(null)}}>
    <h2 id="pending-choice-title">{engine.content.cards[pending.sourceCardId]?.name}</h2>
    <p>{pending.kind==='RITUAL_SUPPORT'?(pending.ritualStage==='DISCARD'?'El hechizo está activado. Elige otra carta para pagar el descarte.':pending.ritualStage==='REVEAL'?'Revela una carta de tu mano. Permanecerá en tu mano.':pending.ritualStage==='RITUAL'?'Elige el ritual que deseas buscar.':pending.ritualStage==='COMPONENT'?'Elige un componente del mismo ritual.':'Elige una carta válida. Se revelará al rival al obtenerla.') : pending.kind === 'INSPECT_TOP' ? 'Las dos primeras cartas de tu mazo, en orden. Solo puedes observarlas.' : pending.kind === 'SUMMON_SACRIFICE' ? 'Elige cuántos HP sacrificar. Debes conservar al menos 1 HP.' : pending.kind === 'RESURRECT' ? 'Elige una invocación muerta para devolverla al campo.' : pending.kind === 'CLEANSE_MINOR' ? 'Elige un único estado menor que eliminar.' : pending.kind === 'BOTTOM_TOP_CARD' ? 'Elige qué carta enviar al fondo del mazo.' : 'Elige una carta para devolverla al mazo y barajarlo.'}</p>
    <div className="summon-search-grid">
      {displayOptions.map(option => {
        const card = option.card;
        const definition = card ? engine.content.cards[card.cardId] : undefined;
        return <button key={option.uid} type="button" disabled={busy || state.phase !== 'PLAYER' || pending.kind === 'INSPECT_TOP'||(pending.kind==='RITUAL_SUPPORT'&&!pending.options.some(o=>o.uid===option.uid))} aria-pressed={pending.kind==='RITUAL_SUPPORT'&&selection?.key===selectionKey&&selection.uid===option.uid} onClick={() => pending.kind==='RITUAL_SUPPORT'?setSelection({key:selectionKey,uid:option.uid}):submit(option.uid)} data-choice-uid={option.uid}>
          <span className="search-art">{card && <SpellArt cardId={card.cardId} spell={definition?.presentation.visualKey ?? card.cardId}/>}</span>
          <strong>{definition?.name ?? (option.sacrificeHp !== undefined ? `Sacrificar ${option.sacrificeHp} HP · invocación ${6 + option.sacrificeHp} HP` : option.status ? engine.content.statuses[option.status]?.name : option.uid)}</strong><p>{definition?.rulesText}</p>{definition&&pending.kind==='RITUAL_SUPPORT'&&<small>{ritualMemberships(engine.content,definition.id).map(m=>engine.content.rituals?.[m.groupId]?.name??m.groupName??m.groupId).join(' · ')}</small>}
        </button>;
      })}
    </div>
    {pending.kind==='RITUAL_SUPPORT'&&<footer><button type="button" disabled={busy||selection?.key!==selectionKey||!pending.options.some(o=>o.uid===selection?.uid)} onClick={()=>selection&&submit(selection.uid)}>Confirmar selección</button>{pending.allowKeep&&<button type="button" disabled={busy} onClick={()=>submit(null)}>No elegir y barajar</button>}</footer>}
    {pending.allowKeep && pending.kind!=='RITUAL_SUPPORT' && <button type="button" disabled={busy} onClick={() => submit(null)}>{pending.kind === 'INSPECT_TOP' ? 'Cerrar inspección' : 'Mantener arriba'}</button>}
  </dialog>;
}
