import { handExcess, keptHandSize, type GameState } from '../../../game';
import { useBattleStore } from '../../store/battleStore';
import '../../../styles/hand-limit.css';

/** Shows the exact excess to discard at the end of the turn. */
export function HandCounter({ state }: { state: Readonly<GameState> }) {
  const kept = keptHandSize(state.player);
  const over = handExcess(state.player) > 0;
  return (
    <span className={`hand-limit-count ${over ? 'is-over' : ''}`} aria-live="polite">
      Mano {state.player.hand.length}/{kept}
      {over && state.phase === 'PLAYER' && <span className="hand-limit-hint"> · descarta {handExcess(state.player)} al finalizar</span>}
    </span>
  );
}

/**
 * Compact picker over the existing hand. Volver cancels the unconfirmed end-turn request;
 * each explicitly confirmed discard is final, and only the last one advances the turn.
 */
export function HandDiscardBar({ state }: { state: Readonly<GameState> }) {
  const pick = useBattleStore((s) => s.handDiscard?.uid ?? null);
  const busy = useBattleStore((s) => s.playbackBusy || s.introLocked);
  const remaining = handExcess(state.player);
  const confirm = useBattleStore((s) => s.confirmHandDiscard);
  const cancel = useBattleStore((s) => s.cancelHandDiscard);
  const name = useBattleStore((s) => {
    const card = pick ? state.player.hand.find((c) => c.uid === pick) : undefined;
    return card ? s.engine?.content.cards[card.cardId]?.name : undefined;
  });
  return (
    <div className="hand-discard-bar" role="region" aria-label="Descarte de fin de turno">
      <span className="hand-discard-text">{name ? `Descartar «${name}» · faltan ${remaining}` : `Elige una carta · faltan ${remaining} para finalizar.`}</span>
      <button type="button" className="hand-discard-confirm" disabled={!pick || busy} onClick={confirm}>
        {remaining === 1 ? 'Descartar y finalizar' : 'Descartar carta'}
      </button>
      <button type="button" className="hand-discard-cancel" disabled={busy} onClick={cancel}>
        Volver
      </button>
    </div>
  );
}
