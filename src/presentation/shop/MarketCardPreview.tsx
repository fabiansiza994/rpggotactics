import {UnknownReceiptCard,useReceiptCardDiagnostics} from "./UnknownReceiptCard";
import { useEffect, useRef, type ReactNode } from "react";
import {CARD_PRESENTATION_CONTENT as DEFAULT_CONTENT} from '../catalog/cardPresentation';
import {CardAcquisition,openMarketExpansion} from './CardAcquisition';
import { ScaledMarketCard } from "./ScaledMarketCard";
import {lockDocumentScroll,containDialogScroll} from "../react/scroll/lockDocumentScroll";
/** One focused card, no duplicated labels or secondary navigation. */
export function MarketCardPreview({
  cardId,
  onClose,
  onExpansion,
  actions,
}: {
  actions?: ReactNode;
  cardId: string | null;
  onClose: () => void;
  onExpansion?: (id:string)=>void;
}) {
  useReceiptCardDiagnostics(cardId ? [cardId] : []);
  const dialog = useRef<HTMLDialogElement>(null),
    closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node || !cardId) return;
    const previous = document.activeElement as HTMLElement | null;
    const unlock=lockDocumentScroll();
    const uncontain=containDialogScroll(node);
    node.showModal();
    closeButton.current?.focus({preventScroll:true});
    return () => {
      if (node.open) node.close();
      uncontain();
      if (previous?.isConnected) previous.focus({preventScroll:true});
      unlock();
    };
  }, [cardId]);
  const card = cardId ? DEFAULT_CONTENT.cards[cardId] : null;
  return (
    <dialog
      ref={dialog}
      className="market-card-preview-dialog"
      data-has-actions={actions ? true : undefined}
      aria-label={card ? `Carta: ${card.name}` : "Carta"}
      onClick={e=>{if(e.target===e.currentTarget)onClose();}}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}

    >
      <button
        ref={closeButton}
        className="market-card-preview-close"
        aria-label="Cerrar carta"
        onClick={onClose}
      >
        ×
      </button>
      {cardId && !card && <UnknownReceiptCard cardId={cardId}/>}
      {card && <><ScaledMarketCard card={card} inspect /><CardAcquisition context="market" cardId={card.id} onExpansion={id=>{onClose();(onExpansion??openMarketExpansion)(id);}}/></>}
      {actions}
    </dialog>
  );
}
