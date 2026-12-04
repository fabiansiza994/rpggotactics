import {incarnationContent} from '../domain/combat/incarnation-state';
import {ancestralAvailable} from '../domain/rituals/ancestral';
import {supportAvailable} from '../domain/cards/ritual-support';
import {publicDeckActivity} from '../domain/cards/deck-activity';
import type { GameState, PlayerState } from '../domain/state';
import type { GameContent } from '../domain/content';
import type { GameEvent } from '../domain/events';
import type { RuleContext } from '../domain/context';
import type { CardDefinition, CardInstance } from '../domain/cards/card';
import { DEFAULT_CONTENT } from '../data';
import { createBattle } from '../engine/setup';
import { executeCommand, type Command } from '../engine/commands';
import { withHeroDeck } from '../collection/profile';
import { randomInt } from '../domain/core/rng';
import { fail, OK, type RuleResult } from '../domain/result';
import { playCard, summonSearchChoices } from '../domain/cards/play-card';
import { checkSilenceResponse, teamLegalResponders } from '../domain/cards/silence-eligibility';
import { consumeCanceledCard, triggerCardCurse } from '../domain/cards/cancellation';
import { requiredRivalZones } from '../domain/cards/rival-zones';
import { allCardEffects } from '../domain/cards/form-effects';
import { worldFrozenCard } from '../domain/cards/world-frozen';
import { updateObjectives } from '../domain/objectives/objective-rules';
import { eliminateSeat, settleTeamBattle } from '../domain/team/team-outcome';
import { finishBattle } from '../domain/objectives/objective-rules';
import { clearTurtleHobble } from '../domain/statuses/turtle-bite';
import { pruneBloodTrails } from '../domain/combat/blood-trail';
import { pruneLifeFeathers } from '../domain/combat/raven';
import {
  aliveSeat, applyTeamFactions, bankOfSeat, seatOfHero, teamOf,
  type ChainLink, type SeatStatus, type TeamMeta,
} from '../domain/team/team-state';
import { advanceTeamTurn, parkRival, setActiveSeat } from './team-turns';
import { customTeamMap, teamMap, teamScenario, type TeamMapDefinition } from './team-maps';
import type { Loadout } from '../pvp/duel';
import type { RoomCustomMap } from '../maps/custom-map';
import { teamPresentationContent } from './team-content';

/** 15 s per chain LINK (never per player), absolute and persisted. */
export const TEAM_CHAIN_LINK_MS = 15_000;
export const TEAM_SEATS = 4;
export const SEAT_LABELS = ['A1', 'B1', 'A2', 'B2'] as const;
export const TEAM_CHAMPION_IDS = ['champion-a1', 'champion-b1', 'champion-a2', 'champion-b2'] as const;
/** Teammate seat (A1 ↔ A2, B1 ↔ B2). */
export const allySeatOf = (seat: number) => (seat + 2) % 4;

/**
 * Builds a 2v2 battle. `loadouts` and spawns are in SEAT order (A1, B1, A2, B2). Each seat gets
 * its own deck, hand, energy and statuses (independent `createBattle` per champion, chained RNG);
 * card uids are prefixed per seat so instances stay unique across the four banks.
 */
export function createTeamBattle(
  loadouts: readonly Loadout[],
  seed: number,
  map: string | RoomCustomMap = 'team_courtyard',
  content: GameContent = DEFAULT_CONTENT,
): GameState {
  if (loadouts.length !== TEAM_SEATS) throw Error('TEAM_SEATS');
  const arena: TeamMapDefinition = typeof map === 'string' ? teamMap(map) : customTeamMap(map);
  const scenario = teamScenario(arena);
  let rng = seed;
  const states = loadouts.map((loadout, seat) => {
    const built = createBattle({ ...scenario, hero: { heroId: loadout.heroId, pos: arena.spawns[seat]! } }, withHeroDeck(content, loadout.heroId, loadout.cards), rng).state;
    rng = built.rngState;
    return built;
  });
  const base = states[0]!;
  const heroes = states.map((s, seat) => {
    const hero = s.units[0]!;
    hero.id = TEAM_CHAMPION_IDS[seat]!;
    s.player.heroId = hero.id;
    for (const pile of [s.player.deck, s.player.hand]) for (const card of pile) card.uid = `s${seat}-${card.uid}`;
    return hero;
  });
  base.units = heroes;
  base.rngState = rng;
  base.nextId = Math.max(...states.map((s) => s.nextId)) + 100;
  const banks: (PlayerState | null)[] = states.map((s) => s.player);
  const meta: TeamMeta = {
    seats: heroes.map((hero, seat) => ({ heroId: hero.id, team: teamOf(seat), status: 'ACTIVE', turnsTaken: 0 })),
    active: 0,
    otherSeat: -1,
    banks,
    startSeat: 0,
  };
  base.duel = {
    ...(content.darkLightRelease ? { darkLightRelease: true as const } : {}),
    competitiveRules: '40_DECK_OUT_V1',
    scoutSiegeRelease: true,
    beastsRelease: true,
    champions: [...TEAM_CHAMPION_IDS],
    active: 0,
    other: banks[1]!,
    turns: 0,
    team: meta,
  };
  // The A1 → B1 → A2 → B2 cycle starts at A1 or B1 (seeded, like the 1v1 first player).
  meta.startSeat = randomInt(base, 2) as 0 | 1;
  meta.active = meta.startSeat;
  base.player = banks[meta.startSeat]!;
  banks[meta.startSeat] = null;
  setActiveSeat(base, meta.startSeat);
  meta.seats[meta.startSeat]!.turnsTaken = 1;
  base.mapId = arena.id;
  if (arena.ambience) base.mapAmbience = arena.ambience;
  base.scenarioId = 'private_team_battle';
  return base;
}

/** Cards whose effect reads ONE rival's private zones or champion: a 2v2 cast names that rival. */
export function needsRivalChoice(def: CardDefinition): boolean {
  return requiredRivalZones(def).length > 0 || allCardEffects(def).some((fx) => fx.type === 'EXECUTIONER_ROULETTE');
}

export const enemySeatsOf = (_meta: TeamMeta, seat: number) => [0, 1, 2, 3].filter((s) => teamOf(s) !== teamOf(seat));

/**
 * The single authoritative entry point for one seat's action (server and local tests). Throws
 * the rule error code when refused; the input state is never mutated (draft copy).
 */
export function applyTeam(state: GameState, seat: number, command: Command, content: GameContent = DEFAULT_CONTENT, now = Date.now()): { state: GameState; events: GameEvent[] } {
  content=incarnationContent(state,content);
  const draft = structuredClone(state), events: GameEvent[] = [];
  const ctx: RuleContext = { state: draft, content, emit: (e) => events.push(e) };
  const result = teamCommand(ctx, seat, command, now);
  if (!result.ok) throw Error(result.error);
  return { state: draft, events };
}

function teamCommand(ctx: RuleContext, seat: number, command: Command, now: number): RuleResult {
  const state = ctx.state, meta = state.duel?.team;
  if (!meta) return fail('INVALID_TARGET', 'No es una batalla por equipos.');
  if (state.outcome) return fail('BATTLE_OVER', 'La batalla terminó.');
  if (!Number.isInteger(seat) || seat < 0 || seat >= TEAM_SEATS) return fail('NOT_PLAYER_TURN', 'Asiento inválido.');
  if (!aliveSeat(meta, seat)) return fail('NOT_PLAYER_TURN', 'Tu campeón ya no participa en esta batalla.');
  if (meta.chain) {
    if (command.type !== 'SILENCE_RESPONSE') return fail('NOT_PLAYER_TURN', 'Hay una cadena abierta.');
    return respondChain(ctx, seat, command, now);
  }
  if (command.type === 'SILENCE_RESPONSE') return fail('INVALID_TARGET', 'La ventana de respuesta ya no existe.');
  if (seat !== meta.active) return fail('NOT_PLAYER_TURN', 'No es tu turno.');
  let rivalHeroId: string | undefined;
  if (command.type === 'PLAY_CARD' || command.type === 'SEARCH_SUMMON') {
    const play = command;
    const card = state.player.hand.find((c) => c.uid === play.cardUid);
    const champion = state.units.find((u) => u.id === state.player.heroId);
    const def = card ? content(ctx).cards[card.cardId] : undefined;
    if (def && needsRivalChoice(worldFrozenCard(def, champion))) {
      const enemies = enemySeatsOf(meta, seat).filter((s) => aliveSeat(meta, s));
      const chosen = play.rivalId === undefined
        ? (enemies.length === 1 ? enemies[0] : undefined)
        : enemies.find((s) => meta.seats[s]!.heroId === play.rivalId);
      if (chosen === undefined) return fail('INVALID_TARGET', play.rivalId === undefined ? 'Elige a cuál de los dos rivales afecta esta carta.' : 'Ese rival no es un objetivo legal.');
      parkRival(state, chosen);
      rivalHeroId = meta.seats[chosen]!.heroId;
    } else if (play.rivalId !== undefined) return fail('INVALID_TARGET', 'Esta carta no elige rival.');
    // Never forward the 2v2-only field into the shared rules.
    const stripped = { ...play };
    delete stripped.rivalId;
    command = stripped;
  }
  const result = executeCommand(ctx, command);
  if (!result.ok) return result;
  if (state.pendingCast) openChain(ctx, now, rivalHeroId);
  afterAction(ctx);
  return OK;
}
const content = (ctx: RuleContext) => ctx.content;

/** Active seat gone mid-turn (counter-attack, curse): its turn ends, nobody gets an extra one. */
function afterAction(ctx: RuleContext): void {
  const meta = ctx.state.duel!.team!;
  if (ctx.state.outcome || meta.chain) return;
  applyTeamFactions(ctx.state);
  if (!aliveSeat(meta, meta.active)) advanceTeamTurn(ctx);
}

/* --------------------------------------- Arcane Chain --------------------------------------- */

/** The engine deferred a cast (a legal answer exists): it becomes link 1 of a chain. */
function openChain(ctx: RuleContext, now: number, rivalHeroId: string | undefined): void {
  const state = ctx.state, meta = state.duel!.team!, pending = state.pendingCast!;
  delete state.pendingCast;
  meta.cast = {
    cardUid: pending.cardUid, cardId: pending.cardId, casterId: pending.casterId, target: pending.target,
    ...(pending.secondary !== undefined ? { secondary: pending.secondary } : {}),
    ...(pending.wallOrientation ? { wallOrientation: pending.wallOrientation } : {}),
    ...(pending.searchUid !== undefined ? { searchUid: pending.searchUid } : {}),
    ...(pending.sacrificeHp !== undefined ? { sacrificeHp: pending.sacrificeHp } : {}),
    paidEnergy: pending.paidEnergy,
    announcement: pending.announcement!,
  };
  const link: ChainLink = { id: pending.id, seat: meta.active, heroId: pending.casterId, cardId: pending.cardId, cardUid: pending.cardUid };
  meta.chain = { links: [link], priorityTeam: teamOf(meta.active) === 0 ? 1 : 0, eligible: [], passed: [], deadline: 0, durationMs: TEAM_CHAIN_LINK_MS, ...(rivalHeroId ? { rivalHeroId } : {}) };
  ctx.emit({ type: 'CHAIN_LINK_ADDED', link: 0, windowId: link.id, cardId: link.cardId, cardUid: link.cardUid, casterId: link.heroId });
  openWindow(ctx, now);
}

/** Priority goes to the opponents of the top link's owner; no legal answer → resolve now. */
function openWindow(ctx: RuleContext, now: number): void {
  const chain = ctx.state.duel!.team!.chain!;
  const top = chain.links[chain.links.length - 1]!;
  chain.priorityTeam = teamOf(top.seat) === 0 ? 1 : 0;
  chain.eligible = teamLegalResponders(ctx, chain.priorityTeam);
  chain.passed = [];
  chain.deadline = now + TEAM_CHAIN_LINK_MS;
  chain.durationMs = TEAM_CHAIN_LINK_MS;
  if (!chain.eligible.length) resolveChain(ctx);
}

/**
 * Answer or pass on the TOP link. Both eligible teammates share the window: the first valid answer
 * the server serializes adds the next link (any later answer names a closed window and is refused
 * before paying anything); the window closes without a new link once every eligible seat passed,
 * or at its deadline (`expireTeamChain`).
 */
function respondChain(ctx: RuleContext, seat: number, response: Extract<Command, { type: 'SILENCE_RESPONSE' }>, now: number, forced = false): RuleResult {
  const state = ctx.state, meta = state.duel!.team!, chain = meta.chain!;
  const top = chain.links[chain.links.length - 1]!;
  if (response.windowId !== top.id) return fail('INVALID_TARGET', 'La ventana de respuesta ya no existe.');
  if (!chain.eligible.includes(seat) || chain.passed.includes(seat)) return fail('NOT_PLAYER_TURN', 'No tienes prioridad en este eslabón.');
  if (!forced && chain.deadline <= now) return fail('INVALID_TARGET', 'La ventana de respuesta venció.');
  if (response.pass) {
    chain.passed.push(seat);
    if (chain.eligible.every((s) => chain.passed.includes(s))) resolveChain(ctx);
    afterAction(ctx);
    return OK;
  }
  const bank = bankOfSeat(state, seat);
  // The caster's pending card is reserved for its own resolution: never a Seal or its cost.
  if (seat === meta.active && meta.cast && (response.sealUid === meta.cast.cardUid || response.discardUid === meta.cast.cardUid))
    return fail('INVALID_TARGET', 'La carta pendiente de la cadena está reservada.');
  const check = checkSilenceResponse(ctx, response.sealUid, response.discardUid, bank);
  if (!check.ok) return check;
  const { caster, seal, discard, definition, price } = check;
  const from = bank.energy;
  bank.energy -= price.cost;
  ctx.emit({ type: 'ENERGY_CHANGED', unitId: caster.id, from, to: bank.energy, max: bank.maxEnergy });
  if (price.scope) {
    caster.costDiscounts = caster.costDiscounts?.filter((d) => d.scope !== price.scope);
    if (!caster.costDiscounts?.length) delete caster.costDiscounts;
  }
  state.stats.cardsPlayed++;
  if (seal.twistedCurse) {
    // Existing curse contract: the Seal is consumed, its owner loses HP and it negates nothing.
    // The cursed answer spends this seat's priority on the link (counts as its pass).
    triggerCardCurse(ctx, bank, seal, definition, caster);
    chain.passed.push(seat);
    updateObjectives(ctx);
    if (state.outcome) return OK;
    chain.eligible = chain.eligible.filter((s) => aliveSeat(meta, s));
    if (chain.eligible.every((s) => chain.passed.includes(s))) resolveChain(ctx);
    afterAction(ctx);
    return OK;
  }
  bank.hand = bank.hand.filter((c) => c.uid !== seal.uid && c.uid !== discard.uid);
  delete discard.publicDiscard;
  bank.discard.push(discard);
  ctx.emit({ type: 'CARD_DISCARDED', cardUid: discard.uid, cardId: discard.cardId, reason: 'EFFECT' });
  ctx.emit({ type: 'CARD_PLAYED', cardUid: seal.uid, cardId: seal.cardId, casterId: caster.id, target: null, impact: { ...caster.pos }, affectedTiles: [{ ...caster.pos }], direction: null });
  consumeCanceledCard(ctx, bank, seal, definition);
  ctx.emit({ type: 'CARD_RESOLVED', cardUid: seal.uid, cardId: seal.cardId });
  const link: ChainLink = { id: `chain-${state.nextId++}`, seat, heroId: caster.id, cardId: seal.cardId, cardUid: seal.uid, negates: chain.links.length - 1 };
  chain.links.push(link);
  ctx.emit({ type: 'CHAIN_LINK_ADDED', link: chain.links.length - 1, windowId: link.id, cardId: link.cardId, cardUid: link.cardUid, casterId: link.heroId, negates: link.negates });
  openWindow(ctx, now);
  afterAction(ctx);
  return OK;
}

/**
 * Reverse resolution (last link first). Each Seal that still stands negates EXACTLY the link it
 * referenced; a negated link does nothing; a link whose owner left the battle fizzles. Then link 1:
 * negated, fizzled or orphaned → consumed without effect (no terrain, summons or residue; costs
 * are never refunded); otherwise it resolves prepaid with its original choices.
 */
function resolveChain(ctx: RuleContext): void {
  const state = ctx.state, meta = state.duel!.team!, chain = meta.chain!, cast = meta.cast!;
  const negated = new Set<number>();
  for (let i = chain.links.length - 1; i >= 1; i--) {
    const link = chain.links[i]!;
    link.outcome = negated.has(i) ? 'NEGATED' : !aliveSeat(meta, link.seat) ? 'FIZZLED' : 'RESOLVED';
    ctx.emit({ type: 'CHAIN_LINK_RESOLVED', link: i, cardId: link.cardId, casterId: link.heroId, outcome: link.outcome });
    if (link.outcome !== 'RESOLVED') continue;
    negated.add(link.negates!);
    const target = chain.links[link.negates!]!;
    ctx.emit({ type: 'CARD_NEGATED', cardUid: target.cardUid, cardId: target.cardId, casterId: target.heroId, responderId: link.heroId });
  }
  const base = chain.links[0]!;
  const rival = chain.rivalHeroId ? seatOfHero(meta, chain.rivalHeroId) : -1;
  delete meta.chain;
  delete meta.cast;
  const card = state.player.hand.find((c) => c.uid === cast.cardUid);
  const definition = card ? ctx.content.cards[card.cardId] : undefined;
  const consume = (outcome: 'NEGATED' | 'FIZZLED') => {
    base.outcome = outcome;
    if (card && definition) {
      consumeCanceledCard(ctx, state.player, card, definition);
      ctx.emit({ type: 'CARD_RESOLVED', cardUid: card.uid, cardId: card.cardId });
    }
    ctx.emit({ type: 'CHAIN_LINK_RESOLVED', link: 0, cardId: base.cardId, casterId: base.heroId, outcome });
    ctx.emit({ type: 'CHAIN_CLOSED', links: chain.links.length });
  };
  if (negated.has(0)) return consume('NEGATED');
  // The named rival left the battle: the card fizzles, it is never redirected to the other rival.
  if (!card || !definition || state.outcome || !aliveSeat(meta, base.seat) || (rival >= 0 && !aliveSeat(meta, rival))) return consume('FIZZLED');
  if (rival >= 0) parkRival(state, rival);
  const played = playCard(ctx, cast.cardUid, cast.target, cast.searchUid, cast.secondary, cast.wallOrientation, 'PREPAID', cast.sacrificeHp);
  if (!played.ok) return consume('FIZZLED');
  base.outcome = 'RESOLVED';
  ctx.emit({ type: 'CHAIN_LINK_RESOLVED', link: 0, cardId: base.cardId, casterId: base.heroId, outcome: 'RESOLVED' });
  ctx.emit({ type: 'CHAIN_CLOSED', links: chain.links.length });
  updateObjectives(ctx);
}

/** Server alarm at the top link's absolute deadline: the window closes, the chain resolves. */
export function expireTeamChain(state: GameState, content: GameContent = DEFAULT_CONTENT, now = Date.now()): { state: GameState; events: GameEvent[] } | null {
  const chain = state.duel?.team?.chain;
  if (!chain || chain.deadline > now || state.outcome) return null;
  content=incarnationContent(state,content);
  const draft = structuredClone(state), events: GameEvent[] = [];
  const ctx: RuleContext = { state: draft, content, emit: (e) => events.push(e) };
  resolveChain(ctx);
  afterAction(ctx);
  return { state: draft, events };
}

/**
 * Voluntary abandon / expired reconnection of ONE seat. Its partner keeps playing (1v2); the team
 * loses only when nobody is left. Pending chain priority of that seat is dropped; when it was the
 * active seat its turn ends at once (a chain it started resolves with the card fizzled).
 */
export function teamSeatLeaves(state: GameState, seat: number | readonly number[], status: Extract<SeatStatus, 'ABANDONED' | 'DISCONNECTED'> = 'ABANDONED', content: GameContent = DEFAULT_CONTENT): { state: GameState; events: GameEvent[] } | null {
  const meta = state.duel?.team;
  // Several seats leaving at the same instant (simultaneous reconnection expiry) leave TOGETHER and
  // the result is settled once: processing order can never pick the winner.
  const seats = (Array.isArray(seat) ? seat : [seat]).filter((s) => meta && aliveSeat(meta, s));
  if (!meta || state.outcome || !seats.length) return null;
  content=incarnationContent(state,content);
  const draft = structuredClone(state), events: GameEvent[] = [];
  const ctx: RuleContext = { state: draft, content, emit: (e) => events.push(e) };
  const m = draft.duel!.team!;
  for (const s of seats) eliminateSeat(ctx, s, status);
  if (settleTeamBattle(ctx, finishBattle)) return { state: draft, events };
  if (m.chain) {
    m.chain.eligible = m.chain.eligible.filter((s) => !seats.includes(s));
    if (seats.includes(m.active) || m.chain.eligible.every((s) => m.chain!.passed.includes(s))) resolveChain(ctx);
  }
  afterAction(ctx);
  return { state: draft, events };
}

/* ------------------------------------- private projections ------------------------------------ */

export interface TeamSeatView {
  seat: number;
  label: (typeof SEAT_LABELS)[number];
  team: 0 | 1;
  heroId: string;
  status: SeatStatus;
  handCount: number;
  deckCount: number;
  discardCount: number;
  altarCount: number;
  energy: number;
  maxEnergy: number;
}
export interface TeamChainView {
  links: { index: number; seat: number; team: 0 | 1; heroId: string; cardId: string; negates?: number; card: CardDefinition }[];
  priorityTeam: 0 | 1;
  deadline: number;
  durationMs: number;
  /** This viewer may answer the top link now. */
  canRespond: boolean;
  /** Only for the priority team's own members (teammates already share hands). */
  eligible?: number[];
  passed?: number[];
  rivalHeroId?: string;
  target: { x: number; y: number } | null;
  /** Caster's own view only: its pending card (reserved: never a Seal or Seal cost). */
  reservedUid?: string;
}
export interface TeamView {
  seat: number;
  allySeat: number;
  active: number;
  startSeat: 0 | 1;
  order: number[];
  seats: TeamSeatView[];
  /** Read-only: the teammate's hand (curse metadata stripped). Enemies only get counts. */
  allyHand: CardInstance[];
  allyAltar: CardInstance[];
  chain: TeamChainView | null;
  winnerTeam: 0 | 1 | -1 | null;
}
const stripCurse = (cards: readonly CardInstance[]) => cards.map((c) => { const copy = structuredClone(c); delete copy.twistedCurse; return copy; });

/**
 * Per-seat wire view. Own bank + teammate's hand (read-only) + public enemy counts. Never: enemy
 * hands, any deck order, seeds/RNG, chain eligibility of the other team, or curse metadata.
 * Factions are relative to the VIEWER's team (allies PLAYER).
 */
export function teamView(state: GameState, seat: number, content: GameContent = DEFAULT_CONTENT): GameState & { team: TeamView } {
  const meta = state.duel!.team!;
  const own = structuredClone(bankOfSeat(state, seat));
  const ally = bankOfSeat(state, allySeatOf(seat));
  const view = structuredClone({ ...state, player: own, duel: undefined }) as GameState;
  const viewerTeam = teamOf(seat);
  for (const unit of view.units) {
    const owner = seatOfHero(meta, unit.summon?.ownerId ?? unit.id);
    if (owner >= 0) unit.faction = teamOf(owner) === viewerTeam ? 'PLAYER' : 'ENEMY';
  }
  view.publicDiscardZones = meta.seats.map((_,index)=>{const bank=bankOfSeat(state,index);return {heroId:bank.heroId,label:`${SEAT_LABELS[index]} · ${index===seat?'Tú':index===allySeatOf(seat)?'Aliado':'Rival'}`,cards:bank.discard.map(({uid,cardId})=>({uid,cardId}))};});
  const enemies = enemySeatsOf(meta, seat).map((s) => bankOfSeat(state, s));
  delete view.pendingCast;
  view.responseWindow = undefined;
  view.deadSummonSources = view.deadSummonSources?.filter((source) => source.ownerId === own.heroId);
  view.competitiveRules = state.duel!.competitiveRules;
  view.opponentDiscard = enemies.flatMap((b) => b.discard.filter((c) => c.publicDiscard === true)).map((c) => structuredClone(c));
  view.searchChoices = own.hand.some((c) => content.cards[c.cardId]?.deckSearch) ? summonSearchChoices({ ...state, player: own, pileCounts: undefined }, content) : [];
  for (const card of [...view.player.hand, ...view.player.discard, ...(view.player.banished ?? []), ...(view.player.altar ?? []), ...(view.searchChoices ?? []), ...(view.opponentDiscard ?? []), ...(view.player.pendingCardChoice?.options.flatMap((o) => (o.card ? [o.card] : [])) ?? [])]) delete card.twistedCurse;
  for (const unit of view.units) if (unit.summon?.recoveredCard) delete unit.summon.recoveredCard.twistedCurse;
  view.ritualSupportLegal=Object.fromEntries(own.hand.filter(c=>content.cards[c.cardId]?.ritualSupport).map(c=>[c.cardId,supportAvailable({...state,player:own,pileCounts:undefined},content,content.cards[c.cardId]!)]));
  view.ancestralLegal=Object.fromEntries(view.player.hand.filter(c=>content.cards[c.cardId]?.ancestralAction||content.cards[c.cardId]?.universalRitualMaterial).map(c=>[c.cardId,ancestralAvailable({state:{...state,player:view.player,pileCounts:undefined},content,emit:()=>{}},content.cards[c.cardId]!)]));
  view.player.deck = [];
  view.scoutSiegeRelease = state.duel!.scoutSiegeRelease === true;
  view.rngState = 0;
  view.nextId = 0;
  const chain = meta.chain;
  view.phase = state.outcome ? 'ENDED' : meta.active === seat && !chain ? 'PLAYER' : 'ENEMY';
  view.activeFaction = view.phase === 'PLAYER' ? 'PLAYER' : 'ENEMY';
  // Counts for client-side previews: the larger enemy pile (the server validates the chosen rival).
  view.pileCounts = {
    deck: own.deck.length,
    discard: own.discard.length,
    opponentHand: Math.max(0, ...enemies.map((b, i) => (aliveSeat(meta, enemySeatsOf(meta, seat)[i]!) ? b.hand.length : 0))),
    opponentDeck: Math.max(0, ...enemies.map((b, i) => (aliveSeat(meta, enemySeatsOf(meta, seat)[i]!) ? b.deck.length : 0))),
    opponentDiscard: enemies.reduce((n, b) => n + b.discard.length, 0),
    opponentAltar: enemies.reduce((n, b) => n + (b.altar?.length ?? 0), 0),
  };
  if (state.outcome)
    view.outcome = { result: meta.winnerTeam === -1 ? 'DRAW' : meta.winnerTeam === viewerTeam ? 'WON' : 'LOST', reason: state.outcome.reason };
  if (view.outcome) clearTurtleHobble(view);
  pruneBloodTrails(view);
  pruneLifeFeathers(view);
  let chainView: TeamChainView | null = null;
  const text = teamPresentationContent(content);
  if (chain) {
    const top = chain.links[chain.links.length - 1]!;
    const inPriority = viewerTeam === chain.priorityTeam;
    const canRespond = chain.eligible.includes(seat) && !chain.passed.includes(seat);
    const cast = meta.cast!;
    chainView = {
      links: chain.links.map((l, index) => ({
        index, seat: l.seat, team: teamOf(l.seat), heroId: l.heroId, cardId: l.cardId,
        ...(l.negates !== undefined ? { negates: l.negates } : {}),
        card: structuredClone(index === 0 ? cast.announcement.card : text.cards[l.cardId]!),
      })),
      priorityTeam: chain.priorityTeam,
      deadline: chain.deadline,
      durationMs: chain.durationMs,
      canRespond,
      ...(inPriority ? { eligible: [...chain.eligible], passed: [...chain.passed] } : {}),
      ...(chain.rivalHeroId ? { rivalHeroId: chain.rivalHeroId } : {}),
      target: cast.target ? { ...cast.target } : null,
      ...(seat === chain.links[0]!.seat ? { reservedUid: cast.cardUid } : {}),
    };
    // Reuse the Negation 2.0 response dialog: the viewer's own answer window for the TOP link.
    if (canRespond)
      view.responseWindow = {
        id: top.id, cardId: top.cardId, casterId: top.heroId, respondingHeroId: own.heroId, deadline: chain.deadline,
        announcement: top.negates === undefined
          ? structuredClone(cast.announcement)
          : { card: structuredClone(text.cards[top.cardId]!), paidEnergy: text.cards[top.cardId]?.cost ?? 0, target: null },
        durationMs: chain.durationMs,
      };
  }
  const seats: TeamSeatView[] = meta.seats.map((s, i) => {
    const bank = bankOfSeat(state, i);
    return { seat: i, label: SEAT_LABELS[i]!, team: teamOf(i), heroId: s.heroId, status: s.status, handCount: bank.hand.length, deckCount: bank.deck.length, discardCount: bank.discard.length, altarCount: bank.altar?.length ?? 0, energy: bank.energy, maxEnergy: bank.maxEnergy };
  });
  return {
    ...view,
    team: {
      seat,
      allySeat: allySeatOf(seat),
      active: meta.active,
      startSeat: meta.startSeat,
      order: [0, 1, 2, 3].map((d) => (meta.startSeat + d) % 4),
      seats,
      allyHand: stripCurse(ally.hand),
      allyAltar: stripCurse(ally.altar ?? []),
      chain: chainView,
      winnerTeam: meta.winnerTeam ?? null,
    },
  };
}

/** Per-seat event projection (same privacy as 1v1; enemy ritual seals lose card identity). */
export function teamEvents(state: GameState, seat: number, events: readonly GameEvent[]): GameEvent[] {
  const meta = state.duel?.team;
  const friendly = new Set(meta ? [meta.seats[seat]?.heroId, meta.seats[allySeatOf(seat)]?.heroId] : []);
  return events
    .filter((e) => !['CARD_DRAWN', 'CARD_DISCARDED', 'DECK_RESHUFFLED'].includes(e.type) || (e.type === 'CARD_DISCARDED' && e.reason === 'PLAYED'))
    .map((e): GameEvent =>
      e.type === 'RITUAL_PIECE_COMMITTED' && !friendly.has(e.casterId)
        ? { type: e.type, casterId: e.casterId, altarSize: e.altarSize, energyCost: e.energyCost }
        : e.type === 'RITUAL_PIECE_RELEASED' && !friendly.has(e.casterId)
          ? { type: e.type, casterId: e.casterId, altarSize: e.altarSize }
          : publicDeckActivity(e,friendly),
    );
}
