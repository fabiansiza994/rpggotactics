import {reconcileAncestralPacts,offerAncestralPactAfterDraw,beginEndTurnDiscard} from '../domain/rituals/ancestral';
import { redemptionSupport, type RedemptionAction } from '../domain/summons/redemption';
import { resolveSilence, type SilenceResponse } from '../domain/cards/silence';
import { resolveCardChoice } from '../domain/cards/card-choice';
import {legendaryStep} from '../domain/combat/legendary-step';
import type { RuleContext } from '../domain/context';
import type { Pos } from '../domain/core/position';
import { playCard } from '../domain/cards/play-card';
import { updateObjectives } from '../domain/objectives/objective-rules';
import { fail, OK, type RuleResult } from '../domain/result';
import { moveUnit } from '../domain/turn/player-actions';
import { endPlayerTurnAndRunRound } from '../domain/turn/turn-flow';
import { endDuelTurn } from '../pvp/duel';
import { endTeamTurn } from '../team/team-turns';
import { activateRitual, commitRitualPiece, releaseRitualPiece } from '../domain/rituals/ritual-rules';
import { checkEndTurnDiscard, discardForHandLimit,handExcess } from '../domain/cards/hand-limit';
import { interact } from '../domain/mechanisms/mechanism-rules';

/**
 * Everything the presentation can ask the engine to do. Plain data, so commands can be
 * logged, replayed or sent over the wire later.
 *
 * Target *selection* (hover, choosing a card, previewing) is presentation state; the engine
 * only validates and resolves the final PLAY_CARD.
 */
export type Command =
  | {type:'REDEMPTION_SUPPORT';unitId:string;targetId:string;action:RedemptionAction}
  | SilenceResponse
  | { type: 'RESOLVE_CARD_CHOICE'; choiceUid: string | null }
  | {type:'LEGENDARY_STEP';to:Pos}
  | { type: 'MOVE_UNIT'; unitId: string; to: Pos }
  /** Play a search card with the chosen card uid: Rastreo (deck) or Eco del Altar (own discard). */
  | { type: 'SEARCH_SUMMON'; cardUid: string; choiceUid: string; rivalId?: string }
  /** `secondary`: only for `pairSwap` cards (Pacto de la Doble Luna's second summon); refused otherwise. */
  /** `rivalId` (2v2 only): the enemy champion a rival-zone card targets (Maldición, Trueque, descartes). */
  | { type: 'PLAY_CARD'; cardUid: string; target: Pos | null; secondary?: Pos; wallOrientation?: import('../domain/cards/targeting').WallOrientation; sacrificeHp?:number; rivalId?: string }
  /** Seal a ritual piece from the hand onto the altar. */
  | { type: 'COMMIT_RITUAL_PIECE'; cardUid: string;ritualId?:'resonance-network' }
  /** Abandon a sealed piece (altar → discard). */
  | { type: 'RELEASE_RITUAL_PIECE'; cardUid: string }
  /** Explicit activation: the rules check and consume the pieces, never the client. */
  | { type: 'ACTIVATE_RITUAL'; ritualId: string; target: Pos | null }
  /** Contextual board action on an adjacent mechanism (Act III): flip a switch, push a statue, take a relic. */
  | { type: 'INTERACT'; mechanismId: string }
  /**
   * `discardUid`: the card discarded to get back to the hand size (required exactly when the hand
   * is over it, refused otherwise; see domain/cards/hand-limit.ts).
   */
  | { type: 'END_TURN'; discardUid?: string };

export type CommandType = Command['type'];

function executeCommandInner(ctx: RuleContext, command: Command): RuleResult {
  if (ctx.state.outcome) return fail('BATTLE_OVER', 'The battle is over.');
  if (ctx.state.phase !== 'PLAYER') return fail('NOT_PLAYER_TURN', 'Not the player turn.');

  if (ctx.state.pendingCast && command.type !== 'SILENCE_RESPONSE') return fail('INVALID_TARGET', 'Hay una ventana de respuesta abierta.');
  if (ctx.state.player.pendingCardChoice && command.type !== 'RESOLVE_CARD_CHOICE')
    return fail('INVALID_TARGET', 'Completa primero la elección de carta pendiente.');

  switch (command.type) {
    case 'REDEMPTION_SUPPORT': return redemptionSupport(ctx, command.unitId, command.targetId, command.action);
    case 'SILENCE_RESPONSE': { const result = resolveSilence(ctx, command); if (result.ok) updateObjectives(ctx); return result; }
    case 'RESOLVE_CARD_CHOICE': return resolveCardChoice(ctx, command.choiceUid);
    case 'LEGENDARY_STEP': {const result=legendaryStep(ctx,command.to);if(result.ok)updateObjectives(ctx);return result;}
    case 'MOVE_UNIT': {
      const result = moveUnit(ctx, command.unitId, command.to);
      if (result.ok) updateObjectives(ctx);
      return result;
    }
    case 'SEARCH_SUMMON': {
      const result = playCard(ctx, command.cardUid, null, command.choiceUid);
      if (result.ok) updateObjectives(ctx);
      return result;
    }
    case 'PLAY_CARD': {
      const result = playCard(ctx, command.cardUid, command.target, undefined, command.secondary, command.wallOrientation,undefined,command.sacrificeHp);
      if (result.ok) updateObjectives(ctx);
      return result;
    }
    case 'COMMIT_RITUAL_PIECE':
      return commitRitualPiece(ctx, command.cardUid,command.ritualId);
    case 'RELEASE_RITUAL_PIECE':
      return releaseRitualPiece(ctx, command.cardUid);
    case 'ACTIVATE_RITUAL': {
      const result = activateRitual(ctx, command.ritualId, command.target);
      if (result.ok) updateObjectives(ctx);
      return result;
    }
    case 'INTERACT': {
      if (ctx.state.duel) return fail('UNKNOWN_MECHANISM', 'No mechanisms in PvP.');
      const result = interact(ctx, command.mechanismId);
      if (result.ok) updateObjectives(ctx);
      return result;
    }
    case 'END_TURN': {
      if(ctx.state.deferredHandLimitRules===1&&handExcess(ctx.state.player)>0&&command.discardUid===undefined){beginEndTurnDiscard(ctx);return OK;}
      const discard = checkEndTurnDiscard(ctx.state, command.discardUid);
      if (!discard.ok) return discard;
      discardForHandLimit(ctx, command.discardUid);
      if(ctx.state.deferredHandLimitRules===1&&handExcess(ctx.state.player)>0){beginEndTurnDiscard(ctx);return OK;}
      if (ctx.state.duel?.team) endTeamTurn(ctx);
      else if (ctx.state.duel) endDuelTurn(ctx);
      else endPlayerTurnAndRunRound(ctx);
      return OK;
    }
  }
}

export function executeCommand(ctx:RuleContext,command:Command):RuleResult{const result=executeCommandInner(ctx,command);if(!result.ok||ctx.state.ancestralRules!==2)return result;reconcileAncestralPacts(ctx.state);if(ctx.state.ancestralEndTurn){delete ctx.state.ancestralEndTurn;if(!ctx.state.outcome){if(ctx.state.duel?.team)endTeamTurn(ctx);else if(ctx.state.duel)endDuelTurn(ctx);else endPlayerTurnAndRunRound(ctx);}}offerAncestralPactAfterDraw(ctx);updateObjectives(ctx);return result;}
