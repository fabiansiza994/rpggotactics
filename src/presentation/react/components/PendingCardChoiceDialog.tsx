import {voluntaryEndDiscard} from '../../input/endTurnDiscard';
import {createPortal} from 'react-dom';
import {ritualMemberships} from '../../../game/domain/rituals/classification';
import {useEffect,useRef,useState} from 'react';
import type {GameEngine,GameState} from '../../../game';
import {useBattleStore} from '../../store/battleStore';
import {CardMiniature} from './CardMiniature';
import '../../../styles/summon-search.css';
const ANCESTRAL_PROMPTS={PLACE:'Elige una casilla libre dentro del alcance de invocación. La selección se valida en el servidor.',RETURN:'Elige una invocación anterior. Solo regresan sus materiales todavía recuperables; después barajarás, robarás y finalizará tu turno.',DISCARD_END:'Completa el descarte obligatorio de fin de turno. No puedes realizar otras acciones.',PACT_PAY:'Puedes cumplir la condición del pacto para buscar un material. Si rechazas, Pacto de Anubis pasa al cementerio.',PACT_TAKE:'Elige exactamente un material ritual. El pago y la búsqueda se resolverán juntos.'};
export function PendingCardChoiceDialog({state,engine}:{state:Readonly<GameState>;engine:GameEngine}){
 const pending=state.player.pendingCardChoice;
 const[selection,setSelection]=useState<{key:string;uid:string}|null>(null);
 const boardPlacement=pending?.kind==='ANCESTRAL'&&pending.ancestralStage==='PLACE';
 const compactDiscard=voluntaryEndDiscard(state);
 const choiceMode=pending?.kind==='RITUAL_SUPPORT'||pending?.kind==='ANCESTRAL';
 const key=pending?`${pending.sourceCardUid}:${pending.ritualStage}:${pending.ancestralStage}:${pending.options.map(o=>o.uid).join(',')}`:'';
 const submit=useBattleStore(s=>s.resolveCardChoice),busy=useBattleStore(s=>s.playbackBusy||s.introLocked),ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(pending&&!boardPlacement&&!compactDiscard&&state.phase==='PLAYER'&&!(pending.kind==='INSPECT_TOP'&&busy)){if(ref.current?.isConnected&&!ref.current.open)ref.current.showModal();}else ref.current?.close();},[pending,state.phase,busy,boardPlacement,compactDiscard]);
 if(!pending||compactDiscard)return null;
 if(boardPlacement)return createPortal(<p className="ancestral-placement-hint" role="status">Elige una casilla resaltada para colocar {pending.sourceCardId==='spectral_shadow'?'la Sombra Espectral':'la Vasija Devoralmas'}.</p>,document.body);
 const displayOptions:typeof pending.options=pending.ritualInspected?.map(card=>({uid:card.uid,card}))??pending.options;
 const prompt=pending.kind==='ANCESTRAL'?ANCESTRAL_PROMPTS[pending.ancestralStage!]:pending.kind==='RITUAL_SUPPORT'?(pending.ritualStage==='DISCARD'?'El hechizo está activado. Elige otra carta para pagar el descarte.':pending.ritualStage==='REVEAL'?'Revela una carta de tu mano. Permanecerá en tu mano.':pending.ritualStage==='RITUAL'?'Elige el ritual que deseas buscar.':pending.ritualStage==='COMPONENT'?'Elige un componente del mismo ritual.':'Elige una carta válida. Se revelará al rival al obtenerla.'):pending.kind==='INSPECT_TOP'?'Las dos primeras cartas de tu mazo, en orden. Solo puedes observarlas.':pending.kind==='SUMMON_SACRIFICE'?'Elige cuántos HP sacrificar. Debes conservar al menos1 HP.':pending.kind==='RESURRECT'?'Elige una invocación muerta para devolverla al campo.':pending.kind==='CLEANSE_MINOR'?'Elige un único estado menor que eliminar.':pending.kind==='BOTTOM_TOP_CARD'?'Elige qué carta enviar al fondo del mazo.':'Elige una carta para devolverla al mazo y barajarlo.';
 return <dialog ref={ref} className="summon-search" data-ritual-support={choiceMode||undefined} aria-labelledby="pending-choice-title" onCancel={e=>{e.preventDefault();if(pending.kind==='INSPECT_TOP'&&!busy)submit(null);}}>
 <h2 id="pending-choice-title">{engine.content.cards[pending.sourceCardId]?.name??'Descartar al finalizar turno'}</h2><p>{pending.ancestralStage==='DISCARD_END'?`Descarta ${Math.max(0,state.player.hand.length-(state.player.handSize??state.player.maxHandSize))} carta(s) más para finalizar el turno.`:prompt}</p>
 <div className="summon-search-grid" data-placement={pending.ancestralStage==='PLACE'||undefined}>
 {displayOptions.map(option=>{const card=option.card,definition=card?engine.content.cards[card.cardId]:undefined;return <button key={option.uid} type="button" disabled={busy||state.phase!=='PLAYER'||pending.kind==='INSPECT_TOP'||(choiceMode&&!pending.options.some(o=>o.uid===option.uid))} aria-pressed={choiceMode&&selection?.key===key&&selection.uid===option.uid} onClick={()=>choiceMode?setSelection({key,uid:option.uid}):submit(option.uid)} data-card-option={!!definition||undefined} aria-label={definition?`${definition.name}${option.description?` · ${option.description}`:''}`:option.label} data-choice-uid={option.uid}>
 {definition&&<CardMiniature def={definition} width={136}/>}
 <strong className={definition?"choice-card-name":undefined}>{option.label??definition?.name??(option.sacrificeHp!==undefined?`Sacrificar ${option.sacrificeHp} HP · invocación ${6+option.sacrificeHp} HP`:option.status?engine.content.statuses[option.status]?.name:option.uid)}</strong>
 {option.description&&<p>{option.description}</p>}{definition&&pending.kind==='RITUAL_SUPPORT'&&<small>{ritualMemberships(engine.content,definition.id).map(m=>engine.content.rituals?.[m.groupId]?.name??m.groupName??m.groupId).join(' · ')}</small>}
 </button>;})}</div>
 {choiceMode&&<footer><button type="button" disabled={busy||selection?.key!==key||!pending.options.some(o=>o.uid===selection?.uid)} onClick={()=>selection&&submit(selection.uid)}>Confirmar selección</button>{pending.allowKeep&&<button type="button" disabled={busy} onClick={()=>submit(null)}>{pending.ancestralStage==='PACT_PAY'?'Romper el pacto':'No elegir y barajar'}</button>}</footer>}
 {pending.allowKeep&&!choiceMode&&<button type="button" disabled={busy} onClick={()=>submit(null)}>{pending.kind==='INSPECT_TOP'?'Cerrar inspección':'Mantener arriba'}</button>}
 </dialog>;
}
