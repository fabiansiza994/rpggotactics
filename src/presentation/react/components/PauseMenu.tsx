import{AudioSettings}from'../../audio/AudioRuntime';
import {CombatImmersionSettings} from './CombatImmersionSettings';
import {drawRitual} from '../../cards/drawRitual';
import {readDrawMode,writeDrawMode} from '../../cards/drawRitualSettings';
import {useEffect,useRef,useState} from 'react';
import {useBattleStore} from '../../store/battleStore';
import '../../../styles/pause-menu.css';
import {readDialogueSettings,writeDialogueSettings} from '../../dialogue/dialogueSession';

export function PauseMenu({busy=false,online=false,onRestart,onExit,onOpenChange,onSurrender,ranked=false,mapTest=false}:{busy?:boolean;online?:boolean;onRestart?:()=>void;onExit:()=>void;onOpenChange?:(open:boolean)=>void;onSurrender?:()=>void;ranked?:boolean;/** Arcane Map Builder sandbox: no campaign wording. */mapTest?:boolean}) {
 const dialog=useRef<HTMLDialogElement>(null);
 const trigger=useRef<HTMLButtonElement>(null);
 const [view,setView]=useState<'main'|'controls'|'restart'|'exit'|'game'|'surrender'>('main');
 const [dialogue,setDialogue]=useState(readDialogueSettings);
 const [drawMode,setDrawMode]=useState(readDrawMode);
 const dialogueKey=online?'pvp':'campaign';
 const toggleDialogue=()=>{const next={...dialogue,[dialogueKey]:!dialogue[dialogueKey]};writeDialogueSettings(next);setDialogue(next);};
 const close=()=>{dialog.current?.close();onOpenChange?.(false);setView('main');trigger.current?.focus();};
 const open=()=>{if(busy)return;setView('main');dialog.current?.showModal();onOpenChange?.(true);};
 useEffect(()=>{
  const key=(e:KeyboardEvent)=>{
   if(e.key!=='Escape'||e.repeat)return;
   if(dialog.current?.open)return; // Native dialog cancel owns its nested-view priority.
   if((e.target as HTMLElement).closest?.('input,textarea,select,[contenteditable="true"]')||Array.from(document.querySelectorAll<HTMLElement>('dialog[open],[role="dialog"]')).some(el=>el.getClientRects().length>0))return;
   const s=useBattleStore.getState();
   if(s.selectedCardUid||s.aim?.source==='tap')return; // Existing card/target cancellation wins.
   const details=document.querySelector<HTMLDetailsElement>('.battle details[open]');
   if(details){details.open=false;e.preventDefault();e.stopImmediatePropagation();return;}
   if(busy||s.state?.outcome)return;
   e.preventDefault();e.stopImmediatePropagation();dialog.current?.showModal();setView('main');onOpenChange?.(true);
  };
  window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);
 },[busy,onOpenChange]);
 return <>
  <button ref={trigger} className="pause-trigger" type="button" disabled={busy} onClick={open} aria-haspopup="dialog"><span aria-hidden="true">Ⅱ</span> Pausa <kbd>Esc</kbd></button>
  <dialog ref={dialog} className="pause-dialog" aria-labelledby="pause-title" onCancel={e=>{e.preventDefault();if(view==='main')close();else setView('main');}}>
   <span className="pause-eyebrow">RPG-GO TACTICS</span><h2 id="pause-title">{online?'Menú de combate':'Combate en pausa'}</h2>
   {online&&<p className="pause-online-note">La partida online continúa. El reloj y el turno del rival no se detienen.</p>}
   {view==='main'?<div className="pause-actions">
    <button autoFocus className="pause-primary" onClick={close}>Reanudar combate</button>
    <button disabled={!onRestart||busy} title={!onRestart?'No disponible en PvP':undefined} onClick={()=>setView('restart')}>Reiniciar combate</button>
    <button onClick={()=>setView('controls')}>Controles</button>
    <button onClick={()=>setView('game')}>Configuración · Juego</button>
    <button onClick={()=>{const next=drawMode==='interactive'?'automatic':'interactive';writeDrawMode(next);setDrawMode(next);drawRitual.complete();}}>Robo de cartas: {drawMode==='interactive'?'Tocar o deslizar':'Automático'}</button>
    <button aria-pressed={dialogue[dialogueKey]} onClick={toggleDialogue}>{online?'Diálogos PvP':'Diálogos de campaña'}: {dialogue[dialogueKey]?'Sí':'No'}</button>
    {onSurrender&&<button className="pause-caution surrender-action" onClick={()=>setView('surrender')}>Rendirse</button>}
    <button className="pause-caution" onClick={()=>setView('exit')}>Volver al menú</button>
   </div>:view==='game'?<div><CombatImmersionSettings/><AudioSettings/><button onClick={()=>setView('main')}>Volver a pausa</button></div>:view==='controls'?<div className="pause-controls">
    <h3>Controles</h3><p>Clic en casilla azul: mover · Clic en carta (o 1–9) y luego en objetivo · Clic derecho / Esc: cancelar.</p>
    <p>Táctil: toca una carta y una casilla para previsualizar. Toca de nuevo el objetivo para confirmar. Toca una casilla azul para mover.</p>
    <p>E: finalizar turno · Esc sin selección: pausa.</p><button onClick={()=>setView('main')}>Volver a pausa</button>
   </div>:<div className="pause-confirm" role="group" aria-label="Confirmar acción">
    <p>{view==='surrender'?`Rendirte cuenta como derrota. ${ranked?'Se aplicarán las pérdidas y límites Ranked vigentes; no recibirás recompensas de victoria.':'La partida finalizará según las reglas actuales del duelo.'}`:view==='restart'?(mapTest?'¿Quieres reiniciar la prueba del mapa? El combate de prueba empieza de nuevo.':'¿Quieres reiniciar este combate? Perderás el progreso del encuentro actual.'):online?'¿Quieres salir? Se aplican las reglas actuales de abandono de la partida online.':mapTest?'¿Quieres volver a la Forja de Mapas? La prueba termina sin recompensas ni progreso; tu mapa se conserva.':'¿Quieres volver al menú? El combate actual se cerrará según las reglas de campaña existentes.'}</p>
    <button className="pause-caution" onClick={()=>{const action=view==='surrender'?onSurrender:view==='restart'?onRestart:onExit;close();action?.();}}>{view==='surrender'?'Sí, rendirme':view==='restart'?'Sí, reiniciar':'Sí, volver al menú'}</button>
    <button onClick={()=>setView('main')}>Cancelar</button>
   </div>}
  </dialog>
 </>;
}
