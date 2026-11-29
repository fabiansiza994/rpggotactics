import type { RuleContext } from '../domain/context';
import type { GameState } from '../domain/state';
import { actSummons } from '../domain/summons/summons';
import { updateObjectives } from '../domain/objectives/objective-rules';
import { startFactionTurn, endFactionTurn, restoreTurnEnergy, resetTurnLimits } from '../domain/turn/turn-flow';
import { tickBoardDurations } from '../domain/terrain/terrain-rules';
import { drawCards, setMovePoints } from '../domain/cards/deck';
import { effectiveMoveRange, unitById } from '../domain/board/occupancy';
import { aliveSeat, applyTeamFactions, teamOf, type TeamMeta } from '../domain/team/team-state';

/** Turn position of a seat inside the cycle that starts at `startSeat` (0..3). */
const cyclePos = (meta: TeamMeta, seat: number) => (seat - meta.startSeat + 4) % 4;

/** Next ACTIVE seat after `from` in A1 → B1 → A2 → B2 order (eliminated seats are skipped). */
export function nextAliveSeat(meta: TeamMeta, from: number): number {
  for (let step = 1; step <= 4; step++) {
    const seat = (from + step) % 4;
    if (aliveSeat(meta, seat)) return seat;
  }
  return from;
}

/**
 * Makes `seat` the active one (its bank becomes `state.player`) and re-parks a living enemy bank
 * in `duel.other`. Banks are moved, never copied: no PlayerState is ever duplicated or merged.
 */
export function setActiveSeat(state: GameState, seat: number): void {
  const duel = state.duel!, meta = duel.team!;
  if (seat !== meta.active) {
    meta.banks[meta.active] = state.player;
    if (seat === meta.otherSeat) {
      state.player = duel.other;
      meta.otherSeat = -1;
    } else {
      state.player = meta.banks[seat]!;
      meta.banks[seat] = null;
    }
    meta.active = seat;
    duel.active = teamOf(seat);
  }
  if (meta.otherSeat < 0 || teamOf(meta.otherSeat) === teamOf(seat)) parkRival(state, defaultRival(meta, seat));
  applyTeamFactions(state);
}

/** First enemy seat after `seat` in turn order, preferring living ones. */
function defaultRival(meta: TeamMeta, seat: number): number {
  const enemies = [1, 2, 3].map((d) => (seat + d) % 4).filter((s) => teamOf(s) !== teamOf(seat));
  return enemies.find((s) => aliveSeat(meta, s)) ?? enemies[0]!;
}

/** Puts `seat`'s bank in `duel.other` (the bank "the rival" rules read). Never the active seat. */
export function parkRival(state: GameState, seat: number): void {
  const duel = state.duel!, meta = duel.team!;
  if (seat === meta.active || seat === meta.otherSeat) return;
  if (meta.otherSeat >= 0) meta.banks[meta.otherSeat] = duel.other;
  duel.other = meta.banks[seat]!;
  meta.banks[seat] = null;
  meta.otherSeat = seat;
}

/**
 * END_TURN in 2v2: the active seat's summons act, its own turn ends (scoped ticks), then the next
 * living seat begins. One full round = every living seat played once (board durations tick then).
 */
export function endTeamTurn(ctx: RuleContext): void {
  actSummons(ctx, ctx.state.player.heroId);
  if (updateObjectives(ctx)) return;
  endFactionTurn(ctx, 'PLAYER');
  if (updateObjectives(ctx)) return;
  advanceTeamTurn(ctx);
}

/**
 * Starts the next living seat's turn. Also used when the active seat leaves the battle in the
 * middle of its own turn (defeat, abandon): its turn simply ends, with no extra turn for anyone.
 */
export function advanceTeamTurn(ctx: RuleContext): void {
  const state = ctx.state, meta = state.duel!.team!;
  for (let guard = 0; guard < 4 && !state.outcome; guard++) {
    const prev = meta.active, next = nextAliveSeat(meta, prev);
    state.duel!.turns++;
    if (cyclePos(meta, next) <= cyclePos(meta, prev)) {
      tickBoardDurations(ctx);
      state.round++;
      if (updateObjectives(ctx)) return;
    }
    setActiveSeat(state, next);
    const seatInfo = meta.seats[next]!;
    ctx.emit({ type: 'TEAM_TURN_STARTED', seat: next, heroId: seatInfo.heroId, round: state.round });
    startFactionTurn(ctx, 'PLAYER');
    if (updateObjectives(ctx)) return;
    if (aliveSeat(meta, next)) {
      restoreTurnEnergy(ctx);
      resetTurnLimits(ctx);
      const champion = unitById(state, state.player.heroId);
      setMovePoints(ctx, champion ? effectiveMoveRange(ctx, champion, state.player.maxMovePoints) : state.player.maxMovePoints);
      // Same draw rule as 1v1: a seat's first turn keeps its opening hand.
      if (seatInfo.turnsTaken >= 1) drawCards(ctx, state.player.drawPerTurn);
      seatInfo.turnsTaken++;
      if (updateObjectives(ctx)) return;
    }
    // A seat that left the battle at its own turn start (failed draw, start-of-turn damage) is
    // skipped; the cycle continues with the next living seat.
    if (aliveSeat(meta, meta.active)) return;
  }
}
