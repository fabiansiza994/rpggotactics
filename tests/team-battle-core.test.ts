import { describe, expect, it } from 'vitest';
import { act, bank, endTurn, HERO, place, spread, teamContent, teamFixture, unit } from './team-battle.fixtures';
import { teamSeatLeaves, teamView, TEAM_CHAMPION_IDS } from '../src/game/team/team-battle';
import { TEAM_MAPS } from '../src/game/team/team-maps';
import { settleTeamBattle } from '../src/game/domain/team/team-outcome';
import { finishBattle } from '../src/game/domain/objectives/objective-rules';
import { ignoresIceMovementPenalty } from '../src/game/domain/cards/world-frozen';
import { createDuel, validateLoadout } from '../src/game/pvp/duel';
import { createProfile } from '../src/game/collection/profile';
import { computeReachable } from '../src/game/domain/board/pathfinding';
import { queryContext } from '../src/game/domain/context';
import { createBattle } from '../src/game/engine/setup';
import { teamScenario } from '../src/game/team/team-maps';
import type { GameState } from '../src/game/domain/state';

const order = (state: GameState) => state.duel!.team!.active;

describe('Team Battle core: seats, turns and resources', () => {
  it('builds four independent champions with unique card instances and team-relative factions', () => {
    const s = teamFixture();
    expect(s.units.map((u) => u.id).sort()).toEqual([...TEAM_CHAMPION_IDS].sort());
    const uids = [0, 1, 2, 3].flatMap((seat) => [...bank(s, seat).hand, ...bank(s, seat).deck].map((c) => c.uid));
    expect(new Set(uids).size).toBe(uids.length);
    expect([0, 1, 2, 3].map((seat) => bank(s, seat).deck.length + bank(s, seat).hand.length)).toEqual([40, 40, 40, 40]);
    expect(unit(s, HERO[2])!.faction).toBe('PLAYER');
    expect(unit(s, HERO[1])!.faction).toBe('ENEMY');
    expect(s.round).toBe(1);
  });
  it('alternates A1 → B1 → A2 → B2 → A1; a round is one turn per living seat; first turns keep the opening hand', () => {
    let s = teamFixture();
    const hands = [0, 1, 2, 3].map((seat) => bank(s, seat).hand.length);
    const seen: number[] = [order(s)];
    for (let i = 0; i < 4; i++) { s = endTurn(s, order(s)); seen.push(order(s)); }
    expect(seen).toEqual([0, 1, 2, 3, 0]);
    expect(s.round).toBe(2);
    // B1/A2/B2 did not draw on their first turn; A1 drew on its second.
    expect(bank(s, 1).hand.length).toBe(hands[1]);
    expect(bank(s, 0).hand.length).toBeGreaterThanOrEqual(Math.min(hands[0]! + 1, bank(s, 0).maxHandSize));
  });
  it('the cycle may start at B1 and keeps the same order', () => {
    let s = teamFixture(undefined, 1);
    const seen = [order(s)];
    for (let i = 0; i < 4; i++) { s = endTurn(s, order(s)); seen.push(order(s)); }
    expect(seen).toEqual([1, 2, 3, 0, 1]);
  });
  it('refuses out-of-turn seats, eliminated seats and SILENCE_RESPONSE without a chain', () => {
    const s = teamFixture();
    expect(() => act(s, 2, { type: 'END_TURN' })).toThrow('NOT_PLAYER_TURN');
    expect(() => act(s, 1, { type: 'END_TURN' })).toThrow('NOT_PLAYER_TURN');
    expect(() => act(s, 0, { type: 'SILENCE_RESPONSE', windowId: 'x', pass: true })).toThrow('INVALID_TARGET');
    const left = teamSeatLeaves(s, 2)!.state;
    expect(() => act(left, 2, { type: 'END_TURN' })).toThrow('NOT_PLAYER_TURN');
  });
  it('each seat spends only its own energy; allies never share banks', () => {
    const s = spread(teamFixture());
    bank(s, 0).hand = [{ uid: 'mm', cardId: 'magic_missile' }];
    place(s, HERO[1], { x: 0, y: 2 });
    const energy = [0, 1, 2, 3].map((seat) => bank(s, seat).energy);
    const next = act(s, 0, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 0, y: 2 } }).state;
    expect(bank(next, 0).energy).toBe(energy[0]! - 1);
    expect([1, 2, 3].map((seat) => bank(next, seat).energy)).toEqual(energy.slice(1));
  });
  it('removing a defeated seat skips it: A1 → B1 → B2 → A1 (no extra turn for the survivor)', () => {
    let s = teamFixture();
    s = teamSeatLeaves(s, 2)!.state;
    const seen = [order(s)];
    for (let i = 0; i < 3; i++) { s = endTurn(s, order(s)); seen.push(order(s)); }
    expect(seen).toEqual([0, 1, 3, 0]);
    expect(s.round).toBe(2);
  });
});

describe('Team Battle core: allies, friendly fire and summons', () => {
  it('Barrier can shield the teammate (ALLY contract) but never an enemy', () => {
    const s = spread(teamFixture());
    place(s, HERO[2], { x: 1, y: 1 });
    bank(s, 0).hand = [{ uid: 'bar', cardId: 'barrier' }, { uid: 'bar2', cardId: 'barrier' }];
    const next = act(s, 0, { type: 'PLAY_CARD', cardUid: 'bar', target: { x: 1, y: 1 } }).state;
    expect(unit(next, HERO[2])!.shield).toBe(4);
    place(next, HERO[1], { x: 2, y: 0 });
    expect(() => act(next, 0, { type: 'PLAY_CARD', cardUid: 'bar2', target: { x: 2, y: 0 } })).toThrow('INVALID_TARGET');
  });
  it('the teammate shield expires at the TEAMMATE turn start, not at the caster turn start', () => {
    let s = spread(teamFixture());
    place(s, HERO[2], { x: 1, y: 1 });
    bank(s, 0).hand = [{ uid: 'bar', cardId: 'barrier' }];
    s = act(s, 0, { type: 'PLAY_CARD', cardUid: 'bar', target: { x: 1, y: 1 } }).state;
    s = endTurn(s, 0); // B1 turn
    expect(unit(s, HERO[2])!.shield).toBe(4);
    s = endTurn(s, 1); // A2 turn starts: its own shield expires now
    expect(unit(s, HERO[2])!.shield).toBe(0);
  });
  it('offensive cards cannot target the teammate and areas exclude allied units', () => {
    const s = spread(teamFixture());
    place(s, HERO[0], { x: 3, y: 3 });
    place(s, HERO[2], { x: 4, y: 3 });
    place(s, HERO[1], { x: 2, y: 3 });
    bank(s, 0).hand = [{ uid: 'mm', cardId: 'magic_missile' }, { uid: 'nova', cardId: 'frost_nova' }];
    expect(() => act(s, 0, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 4, y: 3 } })).toThrow('INVALID_TARGET');
    const hpAlly = unit(s, HERO[2])!.hp, hpEnemy = unit(s, HERO[1])!.hp;
    const after = act(s, 0, { type: 'PLAY_CARD', cardUid: 'nova', target: null });
    expect(unit(after.state, HERO[2])!.hp).toBe(hpAlly);
    expect(unit(after.state, HERO[2])!.statuses.some((x) => x.id === 'ROOTED')).toBe(false);
    expect(unit(after.state, HERO[1])!.hp).toBe(hpEnemy - 1);
    expect(unit(after.state, HERO[1])!.statuses.some((x) => x.id === 'ROOTED')).toBe(true);
    expect(after.events.some((e) => e.type === 'UNIT_DAMAGED' && (e as { unitId: string }).unitId === HERO[2])).toBe(false);
  });
  it('summons are per owner: capacity is individual, they disappear with their owner and never chase allies', () => {
    let s = spread(teamFixture(['summoner', 'mage', 'summoner', 'mage']));
    bank(s, 0).energy = 9;
    bank(s, 0).hand = [{ uid: 'g', cardId: 'summon_pact_golem' }];
    place(s, HERO[0], { x: 4, y: 3 });
    place(s, HERO[2], { x: 5, y: 3 });
    place(s, HERO[1], { x: 4, y: 7 });
    s = act(s, 0, { type: 'PLAY_CARD', cardUid: 'g', target: { x: 4, y: 4 } }).state;
    const golem = s.units.find((u) => u.defId === 'pact_golem')!;
    expect(golem.summon!.ownerId).toBe(HERO[0]);
    // A2's capacity is untouched by A1's summon.
    const hpA2 = unit(s, HERO[2])!.hp;
    for (let i = 0; i < 4; i++) s = endTurn(s, order(s));
    expect(unit(s, HERO[2])!.hp).toBe(hpA2);
    const g2 = s.units.find((u) => u.defId === 'pact_golem')!;
    expect(Math.abs(g2.pos.x - 4) + Math.abs(g2.pos.y - 7)).toBeLessThan(Math.abs(4 - 4) + Math.abs(4 - 7) + 1);
    const gone = teamSeatLeaves(s, 0)!;
    expect(gone.state.units.some((u) => u.summon?.ownerId === HERO[0])).toBe(false);
    expect(gone.state.units.some((u) => u.id === HERO[0])).toBe(false);
    expect(gone.events.filter((e) => e.type === 'UNIT_DEFEATED').every((e) => (e as { reason?: string }).reason === 'ELIMINATED')).toBe(true);
  });
  it('Mundo Gélido: in 2v2 only its owner ignores the ice penalty (teammate included in the effect)', () => {
    const s = teamFixture();
    unit(s, HERO[0])!.statuses.push({ id: 'ABSOLUTE_ZERO', turnsLeft: 5 } as never);
    expect(ignoresIceMovementPenalty(s, unit(s, HERO[0])!)).toBe(true);
    expect(ignoresIceMovementPenalty(s, unit(s, HERO[2])!)).toBe(false);
    expect(ignoresIceMovementPenalty(s, unit(s, HERO[1])!)).toBe(false);
    // 1v1 keeps the allied-faction rule.
    const profile = createProfile(teamContent), l = validateLoadout(profile, 'mage', teamContent);
    const duel = createDuel([l, l], 3, 'DUEL', 'classic', teamContent);
    const owner = duel.units.find((u) => u.id === duel.player.heroId)!;
    owner.statuses.push({ id: 'ABSOLUTE_ZERO', turnsLeft: 5 } as never);
    expect(ignoresIceMovementPenalty(duel, owner)).toBe(true);
  });
});

describe('Team Battle core: defeat, abandon, deck-out and results', () => {
  it('a defeated champion leaves the order; its teammate continues 1v2; the last enemy defeat wins', () => {
    let s = spread(teamFixture());
    place(s, HERO[1], { x: 0, y: 1 });
    unit(s, HERO[1])!.hp = 1;
    bank(s, 0).hand = [{ uid: 'mm', cardId: 'magic_missile' }];
    s = act(s, 0, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 0, y: 1 } }).state;
    expect(s.duel!.team!.seats[1]!.status).toBe('DEFEATED');
    expect(s.outcome).toBeNull();
    s = endTurn(s, 0);
    expect(order(s)).toBe(2);
    s = teamSeatLeaves(s, 3)!.state;
    expect(s.outcome).not.toBeNull();
    expect(s.duel!.team!.winnerTeam).toBe(0);
    expect(teamView(s, 0, teamContent).outcome!.result).toBe('WON');
    expect(teamView(s, 3, teamContent).outcome!.result).toBe('LOST');
  });
  it('voluntary abandon does not defeat the whole team; the remaining partner can still win 1v2', () => {
    let s = teamFixture();
    s = teamSeatLeaves(s, 0)!.state;
    expect(s.outcome).toBeNull();
    expect(s.duel!.team!.seats[0]!.status).toBe('ABANDONED');
    expect(order(s)).toBe(1);
    s = teamSeatLeaves(s, 1)!.state;
    s = teamSeatLeaves(s, 3)!.state;
    expect(s.duel!.team!.winnerTeam).toBe(0);
    expect(teamView(s, 2, teamContent).outcome!.result).toBe('WON');
    expect(teamSeatLeaves(s, 2)).toBeNull(); // idempotent single result
  });
  it('simultaneous elimination of the last champions of both teams is a draw (no processing-order winner)', () => {
    const s = teamFixture();
    const left = teamSeatLeaves(teamSeatLeaves(s, 2)!.state, 3)!.state;
    left.units = left.units.filter((u) => u.id !== HERO[0] && u.id !== HERO[1]);
    const events: unknown[] = [];
    settleTeamBattle({ state: left, content: teamContent, emit: (e) => events.push(e) }, finishBattle);
    expect(left.duel!.team!.winnerTeam).toBe(-1);
    expect(teamView(left, 0, teamContent).outcome!.result).toBe('DRAW');
    expect(teamView(left, 1, teamContent).outcome!.result).toBe('DRAW');
  });
  it('deck-out on a mandatory draw eliminates only that player; its partner keeps playing', () => {
    let s = teamFixture();
    s = endTurn(s, 0); s = endTurn(s, 1); s = endTurn(s, 2); s = endTurn(s, 3); // all first turns done
    bank(s, 1).deck = [];
    s = endTurn(s, 0); // B1 turn starts with an empty deck → B1 out, B2 continues? no: next is A2
    expect(s.duel!.team!.seats[1]!.status).toBe('DECKED_OUT');
    expect(s.outcome).toBeNull();
    expect(order(s)).toBe(2);
    expect(s.units.some((u) => u.id === HERO[1])).toBe(false);
  });
});

describe('Team Battle core: privacy projection', () => {
  it('a seat sees its hand and its teammate hand, enemies only as counts; no deck order or RNG', () => {
    const s = teamFixture();
    bank(s, 1).hand[0]!.twistedCurse = true;
    bank(s, 2).hand[0]!.twistedCurse = true;
    const view = teamView(s, 0, teamContent);
    const wire = JSON.stringify(view);
    for (const enemy of [1, 3]) {
      for (const c of [...bank(s, enemy).hand, ...bank(s, enemy).deck]) expect(wire).not.toContain(`"${c.uid}"`);
      expect(view.team.seats[enemy]!.handCount).toBe(bank(s, enemy).hand.length);
    }
    for (const c of bank(s, 0).deck) expect(wire).not.toContain(`"${c.uid}"`);
    for (const c of bank(s, 2).deck) expect(wire).not.toContain(`"${c.uid}"`);
    expect(view.team.allyHand.map((c) => c.uid)).toEqual(bank(s, 2).hand.map((c) => c.uid));
    expect(wire).not.toContain('twistedCurse');
    expect(view.rngState).toBe(0);
    expect((view as { duel?: unknown }).duel).toBeUndefined();
    expect(view.phase).toBe('PLAYER');
    expect(teamView(s, 2, teamContent).phase).toBe('ENEMY');
    expect(unit(teamView(s, 1, teamContent), HERO[3])!.faction).toBe('PLAYER');
  });
});

describe('Official 2v2 arenas', () => {
  it('four distinct, walkable, connected spawns with point symmetry and team separation', () => {
    for (const map of TEAM_MAPS) {
      const [a1, b1, a2, b2] = map.spawns;
      const keys = new Set(map.spawns.map((p) => `${p.x},${p.y}`));
      expect(keys.size).toBe(4);
      const w = map.layout[0]!.length, h = map.layout.length;
      expect(map.layout.every((row, y) => row === [...map.layout[h - 1 - y]!].reverse().join(''))).toBe(true);
      expect([b1, b2]).toEqual([{ x: w - 1 - a1.x, y: h - 1 - a1.y }, { x: w - 1 - a2.x, y: h - 1 - a2.y }]);
      for (const p of map.spawns) expect(map.layout[p.y]![p.x]).toBe('.');
      for (const a of [a1, a2]) for (const b of [b1, b2]) expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).toBeGreaterThanOrEqual(4);
      const { state } = createBattle(teamScenario(map), teamContent, 1);
      const reach = computeReachable(queryContext(state, teamContent), state.units[0]!);
      for (const p of map.spawns.slice(1)) expect(reach.has(`${p.x},${p.y}`)).toBe(true);
    }
  });
});
