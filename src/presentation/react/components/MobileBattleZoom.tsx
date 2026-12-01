import {zoomDockTop} from '../../mobile/zoomPlacement';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../../../styles/mobile-battle-zoom.css';

/** Presentation only. The canvas remains the single owner of zoom/pan and picking. */
export function MobileBattleZoom({zoom,onZoom}:{zoom:number;onZoom(value:number):void}) {
  const dock=useRef<HTMLDivElement>(null);
  const anchor=useRef<HTMLSpanElement>(null);
  const [target,setTarget]=useState<Element|null>(null);
  useEffect(()=>{setTarget(anchor.current?.closest('.battle')??null);},[]);
  const [open,setOpen]=useState(false);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const dragging=useRef(false);
  const id=useId();
  useLayoutEffect(()=>{
    const node=dock.current;if(!node||!target)return;
    let frame=0;
    const occupiedSelector='.hand .card-select-surface,.end-turn,.mobile-aim-controls button,.battle-pile,.mobile-combat-header,.mobile-player-status,.pause-trigger,.mobile-terrain-trigger,.aim-controls button,.pvp-confirm button,.bug-report-fab,.mobile-card-zoom-button,.card-selection-cancel';
    const rect=(e:Element)=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height};};
    const measure=()=>{
      node.style.removeProperty('top');node.style.removeProperty('bottom');
      if(!node.getBoundingClientRect().width)return;
      const button=rect(node.querySelector('button')!);
      const panel=node.querySelector('.mobile-battle-zoom-panel');
      const occupied=[...target.querySelectorAll(occupiedSelector)].map(rect).filter(r=>r.w&&r.h);
      const y=zoomDockTop(button,panel?rect(panel):null,innerHeight,occupied);
      if(y!==null){node.style.top=`${y}px`;node.style.bottom='auto';}
    };
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure);};
    measure();window.addEventListener('resize',schedule);
    const observer=new ResizeObserver(schedule);
    observer.observe(target);for(const element of target.querySelectorAll(occupiedSelector))observer.observe(element);
    return()=>{cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('resize',schedule);};
  },[target]);
  const clear=()=>{clearTimeout(timer.current);};
  const arm=()=>{clear();if(!dragging.current)timer.current=setTimeout(()=>setOpen(false),3500);};
  useEffect(()=>{if(open)timer.current=setTimeout(()=>setOpen(false),3500);return()=>clearTimeout(timer.current);},[open]);
  const endDrag=()=>{dragging.current=false;arm();};
  const control=<div ref={dock} className="mobile-battle-zoom" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()}>
    <button type="button" className="mobile-battle-zoom-toggle" aria-label="Zoom del tablero" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(v=>!v)}>
      <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6M7 10h6M10 7v6"/></svg>
    </button>
    <div id={id} className="mobile-battle-zoom-panel" style={{visibility:open?'visible':'hidden'}} aria-hidden={!open} inert={!open} role="group" aria-label="Ajustar zoom del tablero" onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')setOpen(false);else arm();}}>
      <output htmlFor={`${id}-range`}>{Math.round(zoom*100)}%</output>
      <button type="button" aria-label="Confirmar zoom" onClick={()=>setOpen(false)}>✓</button>
      <input id={`${id}-range`} type="range" aria-label="Porcentaje de zoom del tablero" min="100" max="280" step="1" value={Math.round(zoom*100)}
        onPointerDown={e=>{dragging.current=true;clear();e.currentTarget.setPointerCapture(e.pointerId);}}
        onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
        onChange={e=>{onZoom(Number(e.currentTarget.value)/100);arm();}} />
    </div>
  </div>;
  return <><span ref={anchor} hidden/>{target?createPortal(control,target):null}</>;
}
