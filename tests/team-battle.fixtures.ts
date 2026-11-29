import { DEFAULT_CONTENT } from '../src/game/data';
import { withDarkLightRelease } from '../src/game/data/dark-light';
import { createProfile } from '../src/game/collection/profile';
import { validateLoadout } from '../src/game/pvp/duel';
import { createTeamBattle, applyTeam, TEAM_CHAMPION_IDS } from '../src/game/team/team-battle';
import { bankOfSeat } from '../src/game/domain/team/team-state';
import type { GameState } from '../src/game/domain/state';
import type { Command } from '../src/game/engine/commands';
import type { Pos } from '../src/game/domain/core/position';

export const teamContent = withDarkLightRelease(DEFAULT_CONTENT);
export const HERO = TEAM_CHAMPION_IDS;

/** Four mage loadouts (A1, B1, A2, B2) unless overridden; the first turn is forced to `start`. */
export function teamFixture(heroes: string[] = ['mage', 'mage', 'mage', 'mage'], start: 0 | 1 = 0, map = 'team_courtyard'): GameState {
  const profile = createProfile(teamContent);
  const loadouts = heroes.map((h) => validateLoadout(profile, h, teamContent));
  for (let seed = 1; seed < 200; seed++) {
    const state = createTeamBattle(loadouts, seed, map, teamContent);
    if (state.duel!.team!.startSeat === start) return state;
  }
  throw Error('no seed');
}
export const bank = (state: GameState, seat: number) => bankOfSeat(state, seat);
export const unit = (state: GameState, id: string) => state.units.find((u) => u.id === id);
export const place = (state: GameState, id: string, pos: Pos) => { unit(state, id)!.pos = { ...pos }; };
export function act(state: GameState, seat: number, command: Command, now = 1000) {
  return applyTeam(state, seat, command, teamContent, now);
}
export const endTurn = (state: GameState, seat: number) => {
  const b = bank(state, seat);
  const extra = b.hand.length > (b.handSize ?? b.maxHandSize) ? { discardUid: b.hand[b.hand.length - 1]!.uid } : {};
  return act(state, seat, { type: 'END_TURN', ...extra }).state;
};
/** Spread the champions so nothing is adjacent unless a test says so. */
export function spread(state: GameState) {
  place(state, HERO[0], { x: 0, y: 0 });
  place(state, HERO[1], { x: 9, y: 7 });
  place(state, HERO[2], { x: 0, y: 7 });
  place(state, HERO[3], { x: 9, y: 0 });
  return state;
}
