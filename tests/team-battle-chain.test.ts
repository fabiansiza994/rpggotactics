import { describe, expect, it } from 'vitest';
import { act, bank, HERO, place, spread, teamContent, teamFixture, unit } from './team-battle.fixtures';
import { expireTeamChain, teamSeatLeaves, teamView, TEAM_CHAIN_LINK_MS } from '../src/game/team/team-battle';
import type { GameState } from '../src/game/domain/state';
import type { CardInstance } from '../src/game/domain/cards/card';

const seal = (uid: string, extra: Partial<CardInstance> = {}): CardInstance => ({ uid, cardId: 'dark_silence_seal', ...extra });
const filler = (uid: string): CardInstance => ({ uid, cardId: 'fireball' });

/** A1 aims Magic Missile at B1. Hands: per seat list of cards; energy 9 everywhere. */
function cast(hands: Record<number, CardInstance[]>, now = 1000) {
  const s = spread(teamFixture());
  place(s, HERO[1], { x: 0, y: 3 });
  for (const seat of [0, 1, 2, 3]) { bank(s, seat).energy = 9; bank(s, seat).hand = hands[seat] ?? []; }
  bank(s, 0).hand.unshift({ uid: 'mm', cardId: 'magic_missile' });
  const hp = unit(s, HERO[1])!.hp;
  const r = act(s, 0, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 0, y: 3 } }, now);
  return { s: r.state, events: r.events, hp };
}
const chain = (s: GameState) => s.duel!.team!.chain!;
const top = (s: GameState) => chain(s).links[chain(s).links.length - 1]!.id;
const answer = (s: GameState, seat: number, sealUid: string, discardUid: string, now = 2000) =>
  act(s, seat, { type: 'SILENCE_RESPONSE', windowId: top(s), pass: false, sealUid, discardUid }, now);
const pass = (s: GameState, seat: number, now = 2000) => act(s, seat, { type: 'SILENCE_RESPONSE', windowId: top(s), pass: true }, now);

describe('Arcane Chain System (2v2)', () => {
  it('no legal answer → no window: the card resolves at once', () => {
    const { s, hp } = cast({});
    expect(s.duel!.team!.chain).toBeUndefined();
    expect(unit(s, HERO[1])!.hp).toBe(hp - 2);
  });
  it('one negation: B1 seals, nobody on team A can answer → the original does nothing; costs are not refunded', () => {
    const r = cast({ 1: [seal('s1'), filler('f1')] });
    expect(chain(r.s).priorityTeam).toBe(1);
    expect(chain(r.s).eligible).toEqual([1]);
    expect(chain(r.s).deadline).toBe(1000 + TEAM_CHAIN_LINK_MS);
    const after = answer(r.s, 1, 's1', 'f1').state;
    expect(after.duel!.team!.chain).toBeUndefined();
    expect(unit(after, HERO[1])!.hp).toBe(r.hp);
    expect(bank(after, 0).energy).toBe(8);
    expect(bank(after, 0).discard.some((c) => c.uid === 'mm')).toBe(true);
    expect(bank(after, 1).energy).toBe(7);
    expect(bank(after, 1).discard.map((c) => c.uid).sort()).toEqual(['f1', 's1']);
  });
  it('negating the negation: A2 protects its partner, the card resolves (3 links, reverse order)', () => {
    const r = cast({ 1: [seal('s1'), filler('f1')], 2: [seal('s2'), filler('f2')] });
    let s = answer(r.s, 1, 's1', 'f1').state;
    expect(chain(s).priorityTeam).toBe(0);
    expect(chain(s).eligible).toEqual([2]);
    const res = answer(s, 2, 's2', 'f2');
    s = res.state;
    expect(unit(s, HERO[1])!.hp).toBe(r.hp - 2);
    const resolved = res.events.filter((e) => e.type === 'CHAIN_LINK_RESOLVED').map((e) => [(e as { link: number }).link, (e as { outcome: string }).outcome]);
    expect(resolved).toEqual([[2, 'RESOLVED'], [1, 'NEGATED'], [0, 'RESOLVED']]);
  });
  it('the spec example: 4 links (B2 negates A2) → B1 still negates Fireball/Missile', () => {
    const r = cast({ 1: [seal('s1'), filler('f1')], 2: [seal('s2'), filler('f2')], 3: [seal('s3'), filler('f3')] });
    let s = answer(r.s, 1, 's1', 'f1').state;
    s = answer(s, 2, 's2', 'f2').state;
    expect(chain(s).eligible).toEqual([1, 3].filter((x) => x === 3));
    const res = answer(s, 3, 's3', 'f3');
    expect(unit(res.state, HERO[1])!.hp).toBe(r.hp);
    const resolved = res.events.filter((e) => e.type === 'CHAIN_LINK_RESOLVED').map((e) => (e as { outcome: string }).outcome);
    expect(resolved).toEqual(['RESOLVED', 'NEGATED', 'RESOLVED', 'NEGATED']);
  });
  it('no artificial cap: the same player answers again with another copy (5+ links) until resources run out', () => {
    const r = cast({ 0: [seal('a1s'), filler('a1f')], 1: [seal('s1'), filler('f1'), seal('s1b'), filler('f1b')], 2: [seal('s2'), filler('f2')] });
    let s = answer(r.s, 1, 's1', 'f1').state;      // link 1 (B1)
    s = answer(s, 2, 's2', 'f2').state;             // link 2 (A2)
    s = answer(s, 1, 's1b', 'f1b').state;           // link 3 (B1 again)
    expect(chain(s).eligible).toEqual([0]);         // A1 still holds a legal Seal
    const res = answer(s, 0, 'a1s', 'a1f');         // link 4 (A1), nobody on B can answer
    expect(res.state.duel!.team!.chain).toBeUndefined();
    // 4 negates 3, 3 negated, 2 negates 1, 1 negated → the missile resolves.
    expect(unit(res.state, HERO[1])!.hp).toBe(r.hp - 2);
    expect(res.events.filter((e) => e.type === 'CHAIN_LINK_ADDED')).toHaveLength(1);
  });
  it('insufficient energy or no second card to discard → not eligible (no window)', () => {
    const r1 = cast({ 1: [seal('s1')] });
    expect(r1.s.duel!.team!.chain).toBeUndefined();
    const s = spread(teamFixture());
    place(s, HERO[1], { x: 0, y: 3 });
    for (const seat of [0, 1, 2, 3]) bank(s, seat).energy = 1;
    bank(s, 1).hand = [seal('s1'), filler('f1')];
    bank(s, 0).hand = [{ uid: 'mm', cardId: 'magic_missile' }];
    const res = act(s, 0, { type: 'PLAY_CARD', cardUid: 'mm', target: { x: 0, y: 3 } });
    expect(res.state.duel!.team!.chain).toBeUndefined();
  });
  it('simultaneous answers: both B teammates are eligible; the first serialized one wins, the late one is refused before paying', () => {
    const r = cast({ 1: [seal('s1'), filler('f1')], 3: [seal('s3'), filler('f3')] });
    expect(chain(r.s).eligible).toEqual([1, 3]);
    const window = top(r.s);
    const first = answer(r.s, 3, 's3', 'f3').state;
    expect(() => act(first, 1, { type: 'SILENCE_RESPONSE', windowId: window, pass: false, sealUid: 's1', discardUid: 'f1' })).toThrow('INVALID_TARGET');
    expect(bank(first, 1).energy).toBe(9);
    expect(bank(first, 1).hand.map((c) => c.uid)).toEqual(['s1', 'f1']);
  });
  it('one teammate passing keeps the shared window open for the other; both passing resolves', () => {
    const r = cast({ 1: [seal('s1'), filler('f1')], 3: [seal('s3'), filler('f3')] });
    let s = pass(r.s, 1).state;
    expect(chain(s).passed).toEqual([1]);
    expect(chain(s).deadline).toBe(r.s.duel!.team!.chain!.deadline);
    expect(() => pass(s, 1)).toThrow('NOT_PLAYER_TURN');
    s = pass(s, 3).state;
    expect(s.duel!.team!.chain).toBeUndefined();
    expect(unit(s, HERO[1])!.hp).toBe(r.hp - 2);
  });
  it('enemies of the window owner cannot answer, nor the caster team on its own link; replays are refused', () => {
    const r = cast({ 1: [seal('s1'), filler('f1')], 2: [seal('s2'), filler('f2')] });
    expect(() => pass(r.s, 2)).toThrow('NOT_PLAYER_TURN');
    expect(() => act(r.s, 0, { type: 'END_TURN' })).toThrow('NOT_PLAYER_TURN');
    const s = answer(r.s, 1, 's1', 'f1').state;
    expect(() => answer(s, 1, 's1', 'f1')).toThrow();
  });
  it('timeout: the absolute deadline resolves the chain; earlier calls do nothing; a late answer is refused', () => {
    const r = cast({ 1: [seal('s1'), filler('f1')] }, 1000);
    const deadline = chain(r.s).deadline;
    expect(expireTeamChain(r.s, teamContent, deadline - 1)).toBeNull();
    expect(() => answer(r.s, 1, 's1', 'f1', deadline)).toThrow('INVALID_TARGET');
    const done = expireTeamChain(r.s, teamContent, deadline)!;
    expect(done.state.duel!.team!.chain).toBeUndefined();
    expect(unit(done.state, HERO[1])!.hp).toBe(r.hp - 2);
  });
  it('a cursed Seal never negates: it costs HP, spends that seat priority and the card resolves', () => {
    const r = cast({ 1: [seal('s1', { twistedCurse: true }), filler('f1')] });
    const res = answer(r.s, 1, 's1', 'f1');
    expect(res.events.some((e) => e.type === 'CARD_CURSE_TRIGGERED')).toBe(true);
    expect(res.events.some((e) => e.type === 'CARD_NEGATED')).toBe(false);
    expect(unit(res.state, HERO[1])!.hp).toBe(r.hp - 5 - 2);
  });
  it('a responder eliminated by its own cursed Seal: seat out, its teammate continues, no stuck chain', () => {
    const r = cast({ 1: [seal('s1', { twistedCurse: true }), filler('f1')], 3: [seal('s3'), filler('f3')] });
    unit(r.s, HERO[1])!.hp = 3;
    const res = answer(r.s, 1, 's1', 'f1');
    expect(res.state.duel!.team!.seats[1]!.status).toBe('DEFEATED');
    expect(chain(res.state).eligible).toEqual([3]);
    const s = pass(res.state, 3).state;
    expect(s.duel!.team!.chain).toBeUndefined();
    expect(s.outcome).toBeNull();
  });
  it('the caster protecting its own card cannot spend that pending card as the Seal cost (found in the 4-client run)', () => {
    const r = cast({ 0: [seal('a1s')], 1: [seal('s1'), filler('f1')] });
    let s = answer(r.s, 1, 's1', 'f1').state;
    // A1 holds only its Seal and the reserved Magic Missile: it is NOT eligible.
    expect(s.duel!.team!.chain).toBeUndefined();
    expect(unit(s, HERO[1])!.hp).toBe(r.hp);
    const r2 = cast({ 0: [seal('a1s'), filler('a1f')], 1: [seal('s1'), filler('f1')] });
    s = answer(r2.s, 1, 's1', 'f1').state;
    expect(chain(s).eligible).toEqual([0]);
    expect(() => answer(s, 0, 'a1s', 'mm')).toThrow('INVALID_TARGET');
    const ok = answer(s, 0, 'a1s', 'a1f');
    expect(unit(ok.state, HERO[1])!.hp).toBe(r2.hp - 2);
  });
  it('the active caster abandoning mid-chain: the card fizzles and the turn passes', () => {
    const r = cast({ 1: [seal('s1'), filler('f1')] });
    const res = teamSeatLeaves(r.s, 0)!;
    expect(res.state.duel!.team!.chain).toBeUndefined();
    expect(unit(res.state, HERO[1])!.hp).toBe(r.hp);
    expect(res.state.duel!.team!.active).toBe(1);
  });
  it('projection: the priority team sees its window; the caster team sees the chain but not who can answer', () => {
    const r = cast({ 1: [seal('s1'), filler('f1')] });
    const b1 = teamView(r.s, 1, teamContent), b2 = teamView(r.s, 3, teamContent), a1 = teamView(r.s, 0, teamContent);
    expect(b1.responseWindow?.id).toBe(top(r.s));
    expect(b1.team.chain!.canRespond).toBe(true);
    expect(b2.team.chain!.eligible).toEqual([1]);
    expect(b2.responseWindow).toBeUndefined();
    expect(a1.team.chain!.eligible).toBeUndefined();
    expect(a1.team.chain!.links[0]!.cardId).toBe('magic_missile');
    expect(a1.phase).toBe('ENEMY');
  });
});

describe('Rival choice: Maldición Retorcida, Trueque del Duende, rival discards', () => {
  it('Maldición curses a deck card of the CHOSEN enemy only; the teammate is never a legal rival', () => {
    const s = spread(teamFixture());
    bank(s, 0).energy = 9;
    bank(s, 0).hand = [{ uid: 'cur', cardId: 'dark_twisted_curse' }, filler('x')];
    expect(() => act(s, 0, { type: 'PLAY_CARD', cardUid: 'cur', target: null })).toThrow('INVALID_TARGET');
    expect(() => act(s, 0, { type: 'PLAY_CARD', cardUid: 'cur', target: null, rivalId: HERO[2] })).toThrow('INVALID_TARGET');
    const next = act(s, 0, { type: 'PLAY_CARD', cardUid: 'cur', target: null, rivalId: HERO[3] }).state;
    expect(bank(next, 3).deck.filter((c) => c.twistedCurse)).toHaveLength(1);
    expect(bank(next, 1).deck.some((c) => c.twistedCurse)).toBe(false);
    expect(JSON.stringify(teamView(next, 0, teamContent))).not.toContain('twistedCurse');
  });
  it('with a single living enemy the rival is implicit; a named dead rival is refused', () => {
    const s = teamSeatLeaves(spread(teamFixture()), 1)!.state;
    bank(s, 0).energy = 9;
    bank(s, 0).hand = [{ uid: 'cur', cardId: 'dark_twisted_curse' }, filler('x')];
    expect(() => act(s, 0, { type: 'PLAY_CARD', cardUid: 'cur', target: null, rivalId: HERO[1] })).toThrow('INVALID_TARGET');
    const next = act(s, 0, { type: 'PLAY_CARD', cardUid: 'cur', target: null }).state;
    expect(bank(next, 3).deck.filter((c) => c.twistedCurse)).toHaveLength(1);
  });
  it('Trueque swaps with a random real card of the chosen enemy, preserving uid/owner/control', () => {
    const s = spread(teamFixture());
    bank(s, 0).energy = 9;
    bank(s, 0).hand = [{ uid: 'tr', cardId: 'dark_goblin_barter' }, { uid: 'mine', cardId: 'fireball' }];
    bank(s, 3).hand = [{ uid: 'theirs', cardId: 'barrier' }];
    const before = bank(s, 1).hand.map((c) => c.uid);
    expect(() => act(s, 0, { type: 'SEARCH_SUMMON', cardUid: 'tr', choiceUid: 'mine' })).toThrow('INVALID_TARGET');
    const next = act(s, 0, { type: 'SEARCH_SUMMON', cardUid: 'tr', choiceUid: 'mine', rivalId: HERO[3] }).state;
    const got = bank(next, 0).hand.find((c) => c.uid === 'theirs')!;
    expect(got).toMatchObject({ originalOwnerId: HERO[3], controllerId: HERO[0], traded: true });
    expect(bank(next, 3).hand.find((c) => c.uid === 'mine')).toMatchObject({ originalOwnerId: HERO[0], controllerId: HERO[3] });
    expect(bank(next, 1).hand.map((c) => c.uid)).toEqual(before);
    expect(() => act(s, 0, { type: 'SEARCH_SUMMON', cardUid: 'tr', choiceUid: 'mine', rivalId: HERO[2] })).toThrow('INVALID_TARGET');
  });
  it('a rival named by a chained card that leaves before resolution makes the card fizzle (no redirect)', () => {
    const s = spread(teamFixture());
    for (const seat of [0, 1, 2, 3]) bank(s, seat).energy = 9;
    bank(s, 0).hand = [{ uid: 'cur', cardId: 'dark_twisted_curse' }, filler('x')];
    bank(s, 1).hand = [seal('s1'), filler('f1')];
    const opened = act(s, 0, { type: 'PLAY_CARD', cardUid: 'cur', target: null, rivalId: HERO[3] }).state;
    expect(opened.duel!.team!.chain!.rivalHeroId).toBe(HERO[3]);
    const left = teamSeatLeaves(opened, 3)!.state;
    const done = pass(left, 1).state;
    expect(done.duel!.team!.chain).toBeUndefined();
    expect(bank(done, 1).deck.some((c) => c.twistedCurse)).toBe(false);
    expect(bank(done, 0).discard.some((c) => c.uid === 'cur')).toBe(true);
  });
});
