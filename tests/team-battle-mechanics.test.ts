import { describe, expect, it } from 'vitest';
import { act, bank, endTurn, HERO, place, spread, teamContent, teamFixture, unit } from './team-battle.fixtures';
import { teamSeatLeaves } from '../src/game/team/team-battle';
import { TEAM_SEAL_TEXT, teamPresentationContent } from '../src/game/team/team-content';
import { createProfile } from '../src/game/collection/profile';
import { validateLoadout } from '../src/game/pvp/duel';
import { createTeamBattle } from '../src/game/team/team-battle';
import { competitiveFixture } from './support/competitive-profile';
import { DEFAULT_CONTENT } from '../src/game/data';
import type { GameState } from '../src/game/domain/state';
import type { CardInstance } from '../src/game/domain/cards/card';

const active = (s: GameState) => s.duel!.team!.active;
const pass = (s: GameState, n: number) => { for (let i = 0; i < n; i++) s = endTurn(s, active(s)); return s; };
const seal = (uid: string, extra: Partial<CardInstance> = {}): CardInstance => ({ uid, cardId: 'dark_silence_seal', ...extra });
const filler = (uid: string): CardInstance => ({ uid, cardId: 'fireball' });

describe('2v2 shared contracts: displacement, counters, damage over time', () => {
  it('Avalancha pushes the enemy in the area but never the teammate', () => {
    const s = spread(teamFixture());
    place(s, HERO[0], { x: 2, y: 3 });
    place(s, HERO[1], { x: 5, y: 3 });
    place(s, HERO[2], { x: 4, y: 4 });
    bank(s, 0).energy = 9;
    bank(s, 0).hand = [{ uid: 'av', cardId: 'avalanche' }];
    const next = act(s, 0, { type: 'PLAY_CARD', cardUid: 'av', target: { x: 4, y: 3 } }).state;
    expect(unit(next, HERO[1])!.pos).not.toEqual({ x: 5, y: 3 });
    expect(unit(next, HERO[2])!.pos).toEqual({ x: 4, y: 4 });
  });
  it('a counter-attack (Riposte) answers only the hostile attacker, never its teammate', () => {
    const s = spread(teamFixture());
    place(s, HERO[0], { x: 3, y: 3 });
    place(s, HERO[1], { x: 3, y: 4 });
    place(s, HERO[2], { x: 2, y: 4 });
    unit(s, HERO[1])!.statuses.push({ id: 'RIPOSTE', turnsLeft: 1 } as never);
    bank(s, 0).hand = [{ uid: 'mm', cardId: 'magic_missile' }];
    const hpA1 = unit(s, HERO[0])!.hp, hpA2 = unit(s, HERO[2])!.hp;
    const r = act(s, 0, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 3, y: 4 } });
    expect(r.events.filter((e) => e.type === 'COUNTER_ATTACK')).toHaveLength(1);
    expect(unit(r.state, HERO[0])!.hp).toBe(hpA1 - 3);
    expect(unit(r.state, HERO[2])!.hp).toBe(hpA2);
  });
  it('poison and bleeding tick and expire on the TARGET own turns only, never on the other three', () => {
    let s = teamFixture();
    unit(s, HERO[1])!.statuses.push({ id: 'POISONED', turnsLeft: 2, sourceId: HERO[0] } as never);
    unit(s, HERO[2])!.statuses.push({ id: 'BLEEDING', turnsLeft: 1, sourceId: HERO[1] } as never);
    const hp = [0, 1, 2, 3].map((i) => unit(s, HERO[i]!)!.hp);
    s = pass(s, 1); // B1 turn starts: poison ticks once
    expect(unit(s, HERO[1])!.hp).toBe(hp[1]! - 1);
    s = pass(s, 1); // A2 turn starts: bleeding ticks once (B1 unchanged)
    expect(unit(s, HERO[1])!.hp).toBe(hp[1]! - 1);
    expect(unit(s, HERO[2])!.hp).toBe(hp[2]! - 1);
    s = pass(s, 2); // B2, A1: nobody ticks
    expect(unit(s, HERO[1])!.hp).toBe(hp[1]! - 1);
    expect(unit(s, HERO[2])!.hp).toBe(hp[2]! - 1);
    s = pass(s, 1); // B1 again: second (last) poison tick
    expect(unit(s, HERO[1])!.hp).toBe(hp[1]! - 2);
    s = pass(s, 4);
    expect(unit(s, HERO[1])!.hp).toBe(hp[1]! - 2); // expired after 2 of B1's turns
    expect(unit(s, HERO[1])!.statuses.some((x) => x.id === 'POISONED')).toBe(false);
    expect(unit(s, HERO[2])!.statuses.some((x) => x.id === 'BLEEDING')).toBe(false);
    expect(unit(s, HERO[0])!.hp).toBe(hp[0]);
    expect(unit(s, HERO[3])!.hp).toBe(hp[3]);
  });
  it('back damage is a QA-only depth rule: PvP content has no qaCombatDepth, so 2v2 never applies it', () => {
    expect(teamContent.qaCombatDepth).toBeUndefined();
  });
});

describe('2v2 shared contracts: glyphs, traps and summons', () => {
  it('a trap springs on an enemy but never on the owner teammate', () => {
    const s = spread(teamFixture());
    s.traps = [{ id: 't1', trapId: 'bramble', ownerId: HERO[0], pos: { x: 0, y: 1 }, damage: 2, turnsLeft: 3 }, { id: 't2', trapId: 'bramble', ownerId: HERO[0], pos: { x: 9, y: 6 }, damage: 2, turnsLeft: 3 }];
    let t = pass(s, 1); // B1 active; B1 at (9,7)
    place(t, HERO[1], { x: 9, y: 7 });
    t.player.movePoints = 3;
    const hpB1 = unit(t, HERO[1])!.hp;
    t = act(t, 1, { type: 'MOVE_UNIT', unitId: HERO[1], to: { x: 9, y: 6 } }).state;
    expect(unit(t, HERO[1])!.hp).toBe(hpB1 - 2);
    t = pass(t, 1); // A2 active at (0,7)
    place(t, HERO[2], { x: 0, y: 2 });
    t.player.movePoints = 3;
    const hpA2 = unit(t, HERO[2])!.hp;
    t = act(t, 2, { type: 'MOVE_UNIT', unitId: HERO[2], to: { x: 0, y: 1 } }).state;
    expect(unit(t, HERO[2])!.hp).toBe(hpA2);
    expect(t.traps!.some((x) => x.id === 't1')).toBe(true);
  });
  it('a glyph strikes the enemies inside at its OWNER turn start, never the teammate standing in it', () => {
    let s = spread(teamFixture());
    place(s, HERO[1], { x: 4, y: 4 });
    place(s, HERO[2], { x: 4, y: 3 });
    s.glyphs = [{ id: 'g1', glyphId: 'ignition_rune', ownerId: HERO[0], tiles: [{ x: 4, y: 3 }, { x: 4, y: 4 }], damage: 3, damageType: 'FIRE' }];
    const hpB1 = unit(s, HERO[1])!.hp, hpA2 = unit(s, HERO[2])!.hp;
    s = pass(s, 3); // B1, A2, B2 turns: not the owner's turn
    expect(unit(s, HERO[1])!.hp).toBe(hpB1);
    s = pass(s, 1); // A1 turn start: resolves
    expect(unit(s, HERO[1])!.hp).toBe(hpB1 - 3);
    expect(unit(s, HERO[2])!.hp).toBe(hpA2);
    expect(s.glyphs ?? []).toHaveLength(0);
  });
  it('summons vanish quietly when their owner dies in combat (no death triggers); other summons stay', () => {
    const s = spread(teamFixture(['summoner', 'mage', 'summoner', 'mage']));
    const summon = (id: string, owner: string, pos: { x: number; y: number }, faction: 'PLAYER' | 'ENEMY') => s.units.push({ id, defId: 'chicken', name: 'Gallina', faction, kind: 'SUMMON', pos, hp: 3, maxHp: 3, shield: 0, armor: 0, moveRange: 2, statuses: [], targetPreference: 'HERO', summon: { ownerId: owner, capacityCost: 1, lastActedRound: 0, readyRound: 1, sourceCardUid: 'src-' + id } } as never);
    summon('c1', HERO[0], { x: 1, y: 0 }, 'PLAYER');
    summon('c2', HERO[2], { x: 1, y: 7 }, 'PLAYER');
    place(s, HERO[0], { x: 0, y: 0 });
    let t = pass(s, 1); // B1 (mage) active
    place(t, HERO[1], { x: 0, y: 2 });
    unit(t, HERO[0])!.hp = 1;
    bank(t, 1).hand = [{ uid: 'mm', cardId: 'magic_missile' }];
    const r = act(t, 1, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 0, y: 0 } });
    t = r.state;
    expect(t.duel!.team!.seats[0]!.status).toBe('DEFEATED');
    expect(t.units.some((u) => u.id === 'c1')).toBe(false);
    expect(t.units.some((u) => u.id === 'c2')).toBe(true);
    expect(r.events.filter((e) => e.type === 'UNIT_DEFEATED' && (e as { unitId: string }).unitId === 'c1').map((e) => (e as { reason?: string }).reason)).toEqual(['ELIMINATED']);
    expect((t.deadSummonSources ?? []).some((x) => x.cardUid === 'src-c1')).toBe(false);
  });
});

describe('2v2 rotation integrity across the four banks', () => {
  it('8 rotations never mix hands, decks, owners or uids between seats', () => {
    let s = teamFixture(['mage', 'summoner', 'mage', 'summoner']);
    const ids = (st: GameState, seat: number) => [...bank(st, seat).hand, ...bank(st, seat).deck, ...bank(st, seat).discard].map((c) => c.uid).sort();
    const start = [0, 1, 2, 3].map((seat) => ids(s, seat));
    for (let i = 0; i < 8; i++) {
      s = endTurn(s, active(s));
      const seat = active(s);
      expect(s.player.heroId).toBe(HERO[seat]);
      expect(s.duel!.other.heroId).not.toBe(s.player.heroId);
      const banks = [0, 1, 2, 3].map((x) => bank(s, x));
      expect(new Set(banks).size).toBe(4);
      banks.forEach((b, x) => { expect(b.heroId).toBe(HERO[x]); expect(ids(s, x)).toEqual(start[x]); });
      for (const u of s.units) if (u.summon) expect(HERO).toContain(u.summon.ownerId);
    }
  });
});

describe('approved product decisions', () => {
  it('(2) a pending link of a champion eliminated before resolution has no effect, costs are not refunded', () => {
    const s = spread(teamFixture());
    place(s, HERO[1], { x: 0, y: 3 });
    for (const seat of [0, 1, 2, 3]) bank(s, seat).energy = 9;
    bank(s, 0).hand = [{ uid: 'mm', cardId: 'magic_missile' }];
    bank(s, 1).hand = [seal('s1'), filler('f1')];
    bank(s, 2).hand = [seal('s2'), filler('f2')];
    bank(s, 3).hand = [seal('s3'), filler('f3')];
    let t = act(s, 0, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 0, y: 3 } }).state;
    const hp = unit(t, HERO[1])!.hp;
    t = act(t, 1, { type: 'SILENCE_RESPONSE', windowId: t.duel!.team!.chain!.links[0]!.id, pass: false, sealUid: 's1', discardUid: 'f1' }).state;
    t = act(t, 2, { type: 'SILENCE_RESPONSE', windowId: t.duel!.team!.chain!.links[1]!.id, pass: false, sealUid: 's2', discardUid: 'f2' }).state;
    expect(t.duel!.team!.chain!.links).toHaveLength(3);
    expect(t.duel!.team!.chain!.eligible).toEqual([3]);
    t = teamSeatLeaves(t, 2)!.state; // A2 (owner of link 3) leaves before resolution
    expect(t.duel!.team!.chain).toBeDefined();
    const done = act(t, 3, { type: 'SILENCE_RESPONSE', windowId: t.duel!.team!.chain!.links[2]!.id, pass: true });
    t = done.state;
    const outcomes = done.events.filter((e) => e.type === 'CHAIN_LINK_RESOLVED').map((e) => `${(e as { link: number }).link}:${(e as { outcome: string }).outcome}`);
    expect(outcomes).toEqual(['2:FIZZLED', '1:RESOLVED', '0:NEGATED']);
    expect(t.duel!.team!.chain).toBeUndefined();
    expect(unit(t, HERO[1])!.hp).toBe(hp); // B1's Seal stands: the missile is negated
    expect(bank(t, 2).energy).toBe(7); // A2's Seal cost is not refunded
  });
  it('(3) deck-out removes only that player; its partner continues and can win', () => {
    let s = pass(teamFixture(), 4);
    bank(s, 0).deck = [];
    s = pass(s, 4); // A1's next turn start: decked out
    expect(s.duel!.team!.seats[0]!.status).toBe('DECKED_OUT');
    expect(s.outcome).toBeNull();
    s = teamSeatLeaves(teamSeatLeaves(s, 1)!.state, 3)!.state;
    expect(s.duel!.team!.winnerTeam).toBe(0);
  });
  it('a chain whose cursed Seal eliminates the last champion of a team ends the match once, card not executed', () => {
    const s = spread(teamFixture());
    place(s, HERO[1], { x: 0, y: 3 });
    for (const seat of [0, 1, 2, 3]) bank(s, seat).energy = 9;
    bank(s, 0).hand = [{ uid: 'mm', cardId: 'magic_missile' }];
    bank(s, 1).hand = [seal('s1', { twistedCurse: true }), filler('f1')];
    let t = teamSeatLeaves(s, 3)!.state; // B2 out: B1 is the last of team B
    bank(t, 1).hand = [seal('s1', { twistedCurse: true }), filler('f1')];
    t = act(t, 0, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 0, y: 3 } }).state;
    unit(t, HERO[1])!.hp = 4;
    const r = act(t, 1, { type: 'SILENCE_RESPONSE', windowId: t.duel!.team!.chain!.links[0]!.id, pass: false, sealUid: 's1', discardUid: 'f1' });
    expect(r.state.duel!.team!.winnerTeam).toBe(0);
    expect(r.state.duel!.team!.chain).toBeUndefined();
    expect(r.events.filter((e) => e.type === 'BATTLE_WON' || e.type === 'BATTLE_LOST' || e.type === 'BATTLE_DRAW')).toHaveLength(1);
    expect(r.events.some((e) => e.type === 'CARD_PLAYED' && (e as { cardId: string }).cardId === 'magic_missile')).toBe(false);
    expect(() => act(r.state, 0, { type: 'END_TURN' })).toThrow('BATTLE_OVER');
  });
  it('(1) the Seal shows its chain text only in 2v2 presentation; 1v1 content keeps its contract', () => {
    expect(teamPresentationContent(teamContent).cards.dark_silence_seal!.rulesText).toBe(TEAM_SEAL_TEXT);
    expect(teamContent.cards.dark_silence_seal!.rulesText).toMatch(/no responde a otro Sello/);
  });
});

describe('champion availability (A)', () => {
  it('every champion with a legal competitive deck can take a 2v2 seat (mage, summoner, warrior)', () => {
    const loadouts = ['mage', 'summoner', 'warrior', 'warrior'].map((hero) => {
      const { profile } = competitiveFixture(hero);
      return validateLoadout(profile, hero, teamContent);
    });
    const s = createTeamBattle(loadouts, 7, 'team_bridge', teamContent);
    expect(s.duel!.team!.seats.map((x) => s.units.find((u) => u.id === x.heroId)!.defId)).toEqual(['mage', 'summoner', 'warrior', 'warrior']);
    void createProfile; void DEFAULT_CONTENT;
  });
});
