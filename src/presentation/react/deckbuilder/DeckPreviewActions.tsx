export function DeckPreviewActions({total,required,owned,inDeck,available,reason,onAdd,onRemove}:{total:number;required:number;owned:number;inDeck:number;available:number;reason:string|null;onAdd():void;onRemove():void}) {
 return <section className="deck-preview-actions" aria-label="Editar mazo desde la carta">
  <div className="deck-preview-controls" role="group" aria-label="Copias de la carta en el mazo">
   <button type="button" className="db-btn" aria-label="Quitar una copia del mazo" title={inDeck===0?'No hay copias de esta carta en el mazo':'Quitar una copia del mazo'} disabled={inDeck===0} onClick={onRemove}>−</button>
   <button type="button" className="db-btn db-btn-primary" aria-label="Añadir una copia al mazo" title={reason??'Añadir una copia al mazo'} disabled={reason!==null} aria-describedby={reason?'deck-preview-reason':undefined} onClick={onAdd}>+</button>
  </div>
  <div aria-live="polite" aria-atomic="true"><strong>Mazo: {total}/{required}</strong><p>Poseídas: {owned} · En mazo: {inDeck} · Disponibles para añadir: {available}</p></div>
  {reason&&<p id="deck-preview-reason" role="status">{reason}</p>}
 </section>;
}
