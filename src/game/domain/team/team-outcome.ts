import type { RuleContext } from '../context';
import type { BattleOutcome } from '../state';
import { pruneBloodTrails } from '../combat/blood-trail';
import { pruneLifeFeathers } from '../combat/raven';
import { pruneScoutResources } from '../combat/scout-siege';
import { clearFrozenWorldTerrain } from '../terrain/terrain-rules';
import { aliveSeat, bankOfSeat, teamOf, type SeatStatus } from './team-state';

/**
 * Takes one seat out of a 2v2 battle (defeat, abandon or failed mandatory draw). Its champion (if
 * still on the board) and every summon it owns leave QUIETLY: no death triggers, recovered cards,
 * resurrection sources, kill credit or rewards. Its traps/glyphs and the statuses timed to its
 * turns go too (they could never expire otherwise). Resources are never transferred. Idempotent.
 */
export function eliminateSeat(ctx: RuleContext, seat: number, status: Exclude<SeatStatus, 'ACTIVE'>): boolean {
  const { state } = ctx, meta = state.duel?.team;
  if (!meta || !aliveSeat(meta, seat)) return false;
  const seatInfo = meta.seats[seat]!;
  seatInfo.status = status;
  const heroId = seatInfo.heroId;
  const hero = state.units.find((u) => u.id === heroId);
  if (hero?.statuses.some((s) => s.id === 'ABSOLUTE_ZERO')) clearFrozenWorldTerrain(ctx, heroId);
  const leaving = state.units.filter((u) => u.id === heroId || u.summon?.ownerId === heroId);
  const ids = new Set(leaving.map((u) => u.id));
  state.units = state.units.filter((u) => !ids.has(u.id));
  for (const unit of leaving)
    ctx.emit({ type: 'UNIT_DEFEATED', unitId: unit.id, faction: unit.faction, kind: unit.kind, pos: { ...unit.pos }, reason: 'ELIMINATED' });
  if (state.traps) state.traps = state.traps.filter((t) => !ids.has(t.ownerId));
  if (state.glyphs) state.glyphs = state.glyphs.filter((g) => !ids.has(g.ownerId));
  for (const unit of state.units)
    unit.statuses = unit.statuses.filter((s) => !(s.expiresAtCasterTurnStart && ids.has(s.expiresAtCasterTurnStart)) && !(s.expiresAfterCasterTurn && ids.has(s.expiresAfterCasterTurn)));
  state.intents = state.intents.filter((i) => !ids.has(i.enemyId));
  pruneBloodTrails(state);
  pruneLifeFeathers(state);
  pruneScoutResources(state);
  delete bankOfSeat(state, seat).pendingCardChoice;
  ctx.emit({ type: 'TEAM_SEAT_ELIMINATED', seat, heroId, status });
  return true;
}

/**
 * 2v2 branch of `updateObjectives`: champions that died mark their seat DEFEATED (and their summons
 * leave); a team with no active seat loses; none on either side (simultaneous) is a draw. One
 * authoritative, idempotent result: `finish` runs once (`finishBattle` ignores a second outcome).
 */
export function settleTeamBattle(ctx: RuleContext, finish: (ctx: RuleContext, outcome: BattleOutcome) => boolean, reason: BattleOutcome['reason'] = 'HERO_DEFEATED'): boolean {
  const { state } = ctx, meta = state.duel!.team!;
  if (state.outcome) return true;
  // Detect every death first, THEN remove summons: an action that killed several champions is
  // judged as a whole, never in processing order.
  const fallen = meta.seats.flatMap((s, i) => (s.status === 'ACTIVE' && !state.units.some((u) => u.id === s.heroId) ? [i] : []));
  for (const seat of fallen) eliminateSeat(ctx, seat, 'DEFEATED');
  const alive = [0, 1].map((team) => meta.seats.some((s, i) => teamOf(i) === team && s.status === 'ACTIVE'));
  if (alive[0] && alive[1]) return false;
  const deckOut = meta.seats.some((s) => s.status === 'DECKED_OUT') && reason === 'DECK_OUT';
  meta.winnerTeam = !alive[0] && !alive[1] ? -1 : alive[0] ? 0 : 1;
  const ownTeam = teamOf(meta.active);
  return finish(ctx, {
    result: meta.winnerTeam === -1 ? 'DRAW' : meta.winnerTeam === ownTeam ? 'WON' : 'LOST',
    reason: deckOut ? 'DECK_OUT' : 'HERO_DEFEATED',
  });
}
