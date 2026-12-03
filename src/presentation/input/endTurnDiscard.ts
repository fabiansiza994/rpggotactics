import type {GameState} from '../../game';
/** Only a voluntary end-turn request may be cancelled; card effects remain mandatory. */
export function voluntaryEndDiscard(state: Readonly<GameState> | null): boolean {
  const p = state?.player.pendingCardChoice;
  return state?.deferredHandLimitRules === 1 && p?.kind === 'ANCESTRAL' && p.ancestralStage === 'DISCARD_END' && p.sourceCardId === 'hand-limit' && p.sourceCardUid === '';
}
