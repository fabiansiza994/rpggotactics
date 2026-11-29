import type { GameState, PlayerState } from '../state';
import type { Unit } from '../entities/unit';
import type { Pos } from '../core/position';
import type { WallOrientation } from '../cards/targeting';

/**
 * Arcane Team Battles 1.0 (private 2v2). Lives in `state.duel.team`; absent = 1v1 / PvE, and every
 * hook below is then a no-op, so no other mode changes behaviour.
 *
 * Seats are the turn order: 0 = A1, 1 = B1, 2 = A2, 3 = B2 (team = seat % 2).
 * Banks (PlayerState) never move between players. At rest:
 *  - the active seat's bank is `state.player` (every existing rule reads it as "the player");
 *  - one enemy bank (`otherSeat`) is parked in `state.duel.other` (rules that read "the rival");
 *  - the remaining two banks are in `banks[seat]` (null for the two seats above).
 * Factions are team-relative to the active seat while actions resolve (allies = PLAYER), so the
 * engine's `areHostile` already excludes allies from attacks, areas and summon AI targeting.
 */
/** DISCONNECTED = reconnection window or disconnection budget exhausted (2v2 only). */
export type SeatStatus = 'ACTIVE' | 'DEFEATED' | 'ABANDONED' | 'DECKED_OUT' | 'DISCONNECTED';
export interface TeamSeat {
  heroId: string;
  team: 0 | 1;
  status: SeatStatus;
  /** Own turns started (draw rule: no draw on a seat's first turn, as in 1v1). */
  turnsTaken: number;
}
export interface ChainLink {
  /** Window id answered by responses to THIS link (`SILENCE_RESPONSE.windowId`). */
  id: string;
  seat: number;
  heroId: string;
  cardId: string;
  cardUid: string;
  /** Index of the link this one negates (absent for link 0, the original activation). */
  negates?: number;
  /** Set during reverse resolution. */
  outcome?: 'RESOLVED' | 'NEGATED' | 'FIZZLED';
}
export interface TeamChain {
  links: ChainLink[];
  /** Team that may answer the top link (the opponents of its owner). */
  priorityTeam: 0 | 1;
  /** Seats of the priority team that could legally answer when this window opened. */
  eligible: number[];
  /** Eligible seats that passed (or spent their answer on a cursed Seal) on the top link. */
  passed: number[];
  /** Absolute server deadline of the top link window (never reset by reconnects or passes). */
  deadline: number;
  durationMs: number;
  /** Rival chosen by the original card (Maldición / Trueque / descarte rival), if any. */
  rivalHeroId?: string;
}
export interface TeamPendingCast {
  cardUid: string;
  cardId: string;
  casterId: string;
  target: Pos | null;
  secondary?: Pos | null;
  wallOrientation?: WallOrientation;
  searchUid?: string;
  sacrificeHp?: number;
  paidEnergy: number;
  announcement: { card: import('../cards/card').CardDefinition; paidEnergy: number; target: Pos | null; secondary?: Pos | null };
}
export interface TeamMeta {
  seats: TeamSeat[];
  active: number;
  otherSeat: number;
  banks: (PlayerState | null)[];
  /** Index (0/1) of the first seat: the cycle A1 → B1 → A2 → B2 starts at A1 or B1. */
  startSeat: 0 | 1;
  chain?: TeamChain;
  cast?: TeamPendingCast;
  /** Authoritative result: winning team, or -1 for a draw. */
  winnerTeam?: 0 | 1 | -1;
}

export const teamOf = (seat: number): 0 | 1 => (seat % 2) as 0 | 1;
export const teamMeta = (state: Pick<GameState, 'duel'>): TeamMeta | undefined => state.duel?.team;
export const isTeamBattle = (state: Pick<GameState, 'duel'>): boolean => !!state.duel?.team;

export function seatOfHero(meta: TeamMeta, heroId: string | undefined): number {
  return heroId === undefined ? -1 : meta.seats.findIndex((s) => s.heroId === heroId);
}

/** Bank (PlayerState) of a seat wherever it is parked. */
export function bankOfSeat(state: GameState, seat: number): PlayerState {
  const meta = state.duel!.team!;
  if (seat === meta.active) return state.player;
  if (seat === meta.otherSeat) return state.duel!.other;
  return meta.banks[seat]!;
}

/** Bank of a champion id in any mode (1v1: player/other; 2v2: any of the four seats). */
export function bankOfHero(state: GameState, heroId: string | undefined): PlayerState | undefined {
  if (!heroId) return undefined;
  if (state.player.heroId === heroId) return state.player;
  if (state.duel?.other.heroId === heroId) return state.duel.other;
  return state.duel?.team?.banks.find((b) => b?.heroId === heroId) ?? undefined;
}

/** Champion that owns a unit (itself for a champion, the owner for a summon). */
export const unitOwnerId = (unit: Pick<Unit, 'id' | 'kind' | 'summon'>): string =>
  unit.summon?.ownerId ?? unit.id;

/**
 * Turn-boundary scope: in 2v2 only the ACTIVE seat's champion and summons tick at its turn start /
 * end (statuses, shields, durations, glyphs, winter pulses), so every effect keeps its original
 * unit (own turns, the target's turns, or full rounds). Always true outside 2v2.
 */
export function inTurnScope(state: Pick<GameState, 'duel' | 'player'>, unit: Pick<Unit, 'id' | 'kind' | 'summon'>): boolean {
  if (!state.duel?.team) return true;
  return unitOwnerId(unit) === state.player.heroId;
}

/** 2v2: allied units that belong to ANOTHER seat (the teammate's champion and summons). */
export function isTeammateUnit(state: Pick<GameState, 'duel'>, caster: Pick<Unit, 'id' | 'summon' | 'kind'>, unit: Pick<Unit, 'id' | 'summon' | 'kind'>): boolean {
  const meta = state.duel?.team;
  if (!meta) return false;
  const a = seatOfHero(meta, unitOwnerId(caster)), b = seatOfHero(meta, unitOwnerId(unit));
  return a >= 0 && b >= 0 && a !== b && teamOf(a) === teamOf(b);
}

/** Recompute team-relative factions for the active seat (allies PLAYER, opponents ENEMY). */
export function applyTeamFactions(state: GameState): void {
  const meta = state.duel?.team;
  if (!meta) return;
  const activeTeam = teamOf(meta.active);
  for (const unit of state.units) {
    const seat = seatOfHero(meta, unitOwnerId(unit));
    if (seat < 0) continue;
    unit.faction = teamOf(seat) === activeTeam ? 'PLAYER' : 'ENEMY';
  }
}

export const aliveSeat = (meta: TeamMeta, seat: number): boolean => meta.seats[seat]?.status === 'ACTIVE';
