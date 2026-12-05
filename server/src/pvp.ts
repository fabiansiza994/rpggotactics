import {isStandardBotChampion} from '../../src/game/ai/bot-champions';
import {createLegendaryDuel,applyLegendaryTurn} from '../../src/game/legendary/combat';
import {isBossId,LEGENDARY_PROTOCOL} from '../../src/game/legendary/definitions';
import {INFORMED_RESPONSE_PROTOCOL,negotiateResponseProtocol,responseDuration} from '../../src/protocol/negationResponse';
import {worldFrozenCard} from '../../src/game/domain/cards/world-frozen';
import {protectionRpc,type ProtectionEvent} from './rankedProtection';
import {READINESS_PROTOCOL,newPreparation,preparationBlocks,acknowledgePreparation,abortPreparation,type BattlePreparation} from '../../src/protocol/battleReadiness';
import { withDarkLightRelease } from '../../src/game/data/dark-light';
import {CONTENT_RELEASE,supportsRoomRelease,canRunRoomRules} from '../../src/game/pvp/content-release';
import { botPause, botActionTiming, pacingCredit } from "./botPacing";
import { botChampionAvatar } from "./botChampions";
import { profileAvatar } from "../../src/shared/profileAvatars";
import {
  BOT_POLICY,
  BOT_POLICY_VERSION,
  botTurnBudget,
  publicBotIdentity,
  type BotIdentity,
} from "../../src/game/ai/ranked-bot-policy";
import { botObservation, planBot } from "../../src/game/ai/ranked-bot";
import { botSettlementStatements, botResult } from "./rankedBots";
import { botDeck } from "../../src/game/ai/ranked-bot-deck";
import { rankedBotCatalog } from "./rankedBotCatalog";
import { withShapeshifterRelease } from "../../src/game/data/shapeshifter-release";
import { withArcher } from "../../src/game/data/archer";
import { pvpMap } from "../../src/game/pvp/maps";
import type { PvpMode } from "../../src/game/pvp/dominion";
import {
  activeDeck,
  DECK_ID_PATTERN,
  COMPETITIVE_DECK_RULES as DECK_RULES,
  deckStatus,
  DEFAULT_CONTENT,
  fallbackDiscardUid,
  heroProfile,
  isChampionUnlocked,
  ownedFor,
  type GameState,
  type GameEvent,
  type Command,
} from "../../src/game";
import {
  applyDuel,
  createDuel,
  duelEvents,
  duelView,
  validateLoadout,
  type Loadout,
} from "../../src/game/pvp/duel";
import { loadPlayer } from "./repo";
import { equippedPublic } from "./store";
import { matchPlayerStatements } from "./pvpHistory";
import { championAllowed } from "./warriorRelease";
import {
  rankedOutcomes,
  rankedResultStatements,
  type RankedSeatOutcome,
} from "./rankedResults";
import { rankedTrackResultStatements } from "./rankedTrack";
import { premiumConfigured, premiumResultStatements } from "./rankedPremium";
import { RANKED_RULES } from "../../src/game/ranked/ranked";
import { equippedTitle, masteryAllowed, pvpMastery } from "./mastery";
import { resolvePlayableMap, RESERVABLE_REVISION, type FrozenRoomMap } from "./customMaps";
import { CUSTOM_HISTORY_MODE } from "./pvpHistory";
import { isCustomMapRef, parseCustomMapRef, type CustomDuelMap, type RoomCustomMap } from "../../src/game/maps/custom-map";
import type { Env } from "./db";
import { checkSession, recheckDue, SESSION_BINDING_RETRY, SESSION_RENEW_CLOSE, SESSION_REVOKED_CLOSE } from "./sessionAuth";

interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  setAlarm(time: number): Promise<void>;
  deleteAlarm(): Promise<void>;
  delete?(key:string): Promise<boolean>;
  transaction?<T>(callback: (storage: Storage) => Promise<T>): Promise<T>;
}
interface RoomContext {
  storage: Storage;
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
  acceptWebSocket(ws: Socket, tags?: string[]): void;
  getWebSockets(tag?: string): Socket[];
}
interface Socket extends WebSocket {
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): {
    seat: number;
    clientRelease?: string;
    botProtocol?: string;
    legendaryProtocol?:string;
    /** SEC-002: digest of the session that obtained the ticket, and when it was last confirmed. */
    sid?: string | null;
    sessionCheckedAt?: number;
  };
}
export interface RoomNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}
interface Member {
  responseProtocol?: string;
  clientRelease?: string;
  id: number | null;
  kind?: "HUMAN" | "BOT";
  name: string;
  loadout: Loadout;
  ready: boolean;
  offlineAt: number | null;
  /** Equipped profile frame (public cosmetic, resolved from D1 by the outer Worker). */
  avatarId?: string | null;
  frameId?: string | null;
  /** Equipped mastery title id (public, resolved from D1 by the outer Worker). */
  titleId?: string | null;
  /** Equipped Ranked crest / victory badge (public cosmetics, resolved from D1 by the outer Worker). */
  crestId?: string | null;
  badgeId?: string | null;
}
export interface Room {
  /** Timing version negotiated once at admission, absent means legacy five seconds. */
  responseProtocol?: string;
  /** Immutable engine version; absent means pre-expansion and requires the old Worker. */
  rulesRelease?: string;
  contentRelease?: string;
  mode?: PvpMode;
  mapId?: string;
  /**
   * Arcane Map Builder: the full frozen revision (`mapId` = `custom:<id>@<rev>`), resolved and
   * validated by the outer Worker. Later edits/deletes of the source map never reach this room.
   */
  customMap?: RoomCustomMap & { pvp: CustomDuelMap };
  matchId: string;
  firstPlayer: number;
  code: string;
  createdAt: number;
  /** When both players were ready and the game began (history duration). Absent on older rooms. */
  startedAt?: number | null;
  expiresAt: number;
  version: number;
  members: Member[];
  game: GameState | null;
  deadline: number | null;
  preparation?: BattlePreparation & {protectionEvents?:{userId:number;event:ProtectionEvent}[];serverFault?:boolean};
  responseTurnRemainingMs?: number;
  result: {
    winner: number | null;
    loser: number | null;
    reason: string;
    finishedAt: number;
  } | null;
  commandCount: number;
  ticket: Record<string, { seat: number; expires: number; sid?: string | null }>;
  rematch: number[];
  /** Ranked Preseason room (created only by the queue): RP per seat at match start + applied result. */
  bot?: {
    identity: BotIdentity;
    policy: typeof BOT_POLICY;
    nextDecisionAt: number | null;
    nextDelayMs?: number;
    pacingCreditMs?: number;
    pendingEnd?: { turn: number; command: Command };
    turn: number;
    actions: number;
    errors: number;
    cpuMs: number;
    nodes?: number;
    outcome: Awaited<ReturnType<typeof botResult>>;
  };
  ranked?: {
    rp: [number, number];
    outcome: (RankedSeatOutcome | null)[] | null;
  };
}
export const compatibleReadySeats = (
  members: readonly { clientRelease?: string }[],
): boolean =>
  members.length === 2 &&
  members.every((m) => m.clientRelease === CONTENT_RELEASE);

const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
export const randomCode = () =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(8)),
    (n) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[n % 32],
  ).join("");
const secret = () => crypto.randomUUID();

/** Keep-alive frames carry no game action: they never need a fresh session check. */
function isHeartbeat(message: string | ArrayBuffer): boolean {
  if (typeof message !== "string") return false;
  if (message === "ping" || message === "pong") return true;
  try {
    const type = (JSON.parse(message) as { type?: unknown } | null)?.type;
    return type === "ping" || type === "pong";
  } catch {
    return false;
  }
}

/** Open casual rooms a player may author at once (unchanged limit; SEC-005 makes it atomic). */
const AUTHORED_ROOM_LIMIT = 3;

/** Outer Worker resolves identity and server-owned loadout. This DO has no public route. */
export async function pvpRoute(
  request: Request,
  env: Env,
  caller: { userId: number; username: string; sid?: string | null },
  /**
   * Server-internal only (friend invites): a custom map already resolved and access-checked, and
   * the room code fixed when the invite was claimed (so a retried accept reaches the SAME room).
   */
  internal?: { customMapDef?: FrozenRoomMap; roomCode?: string; inviteExpect?: { mode: string; mapId: string } },
): Promise<Response> {
  if (!env.PVP_ROOMS)
    return response({ error: { message: "PvP no disponible." } }, 503);
  const path = new URL(request.url).pathname,
    db = env.DB;
  if (path.endsWith("/active")) {
    const row = await db
      .prepare(
        "SELECT code FROM tactics_pvp_rooms WHERE (player_a=? OR player_b=?) AND expires_at>? AND finished_at IS NULL ORDER BY created_at DESC LIMIT 1",
      )
      .bind(caller.userId, caller.userId, Date.now())
      .first();
    return response({ code: row?.code ?? null });
  }
  let body: Record<string, unknown> = {};
  if (request.method !== "GET") {
    const raw = await request.text();
    if (raw.length > 8192)
      return response(
        { error: { message: "Solicitud demasiado grande." } },
        413,
      );
    try {
      body = JSON.parse(raw);
    } catch {
      return response({ error: { message: "Solicitud inválida." } }, 400);
    }
  }
  let code = String(
    body.code ?? new URL(request.url).searchParams.get("code") ?? "",
  )
    .trim()
    .toUpperCase();
  const create = path.endsWith("/create");
  // Only the Worker may describe a custom map to a room or an invite's expected identity:
  // never trust client-sent values for either.
  delete body.customMapDef;
  delete body.inviteExpect;
  if (internal?.inviteExpect) body.inviteExpect = internal.inviteExpect;
  if (
    create &&
    body.mode !== undefined &&
    body.mode !== "DUEL" &&
    body.mode !== "DOMINION"
  )
    return response({ error: { message: "Modo inválido." } }, 400);
  if (create && internal?.customMapDef) {
    body.customMapDef = internal.customMapDef;
    body.mode = "DUEL";
  } else if ((create || path.endsWith("/map")) && body.customMap !== undefined && body.customMap !== null) {
    // Arcane Map Builder: private 1v1 duels only (never Ranked, Dominion, bots or Story).
    if (body.mode !== undefined && body.mode !== "DUEL")
      return response({ error: { code: "CUSTOM_MAP_MODE", message: "Los mapas personalizados solo admiten Duelo 1v1." } }, 400);
    const selector = body.customMap as Record<string, unknown>;
    const resolved = await resolvePlayableMap(db, caller.userId, typeof selector === "object" && selector ? selector : {});
    if ("error" in resolved)
      return response({ error: { code: "CUSTOM_MAP_UNAVAILABLE", message: "Ese mapa personalizado no está disponible o no es jugable." } }, 400);
    body.customMapDef = { ref: resolved.ref, name: resolved.name, revision: resolved.revision, map: resolved.body, pvp: resolved.pvp };
    body.mode = "DUEL";
  } else if (create || path.endsWith("/map")) {
    try {
      pvpMap(
        body.mapId ?? "classic",
        body.mode === "DOMINION" ? "DOMINION" : "DUEL",
      );
    } catch {
      return response({ error: { message: "Mapa incompatible." } }, 400);
    }
  }
  if (create) {
    const fixed = internal?.roomCode;
    // An invite retry re-opening its own already-registered room is not a new authored room.
    const own = fixed
      ? await db.prepare("SELECT 1 AS ok FROM tactics_pvp_rooms WHERE code=? AND player_a=?").bind(fixed, caller.userId).first()
      : null;
    const active = own
      ? null
      : await db
      .prepare(
        "SELECT count(*) AS n FROM tactics_pvp_rooms WHERE player_a=? AND expires_at>? AND finished_at IS NULL",
      )
      .bind(caller.userId, Date.now())
      .first<{ n: number }>();
    if ((active?.n ?? 0) >= AUTHORED_ROOM_LIMIT)
      return response(
        { error: { message: "Cierra tus salas pendientes primero." } },
        429,
      );
    code = fixed ?? randomCode();
  }
  if (!/^[A-Z2-9]{8}$/.test(code))
    return response({ error: { message: "Código inválido." } }, 400);
  // Arcane Team Battles: a 2v2 code (always 'T…', registered in 0042) is never a 1v1 room, so an
  // older client entering it gets an explicit refusal instead of an empty duel lobby.
  if (path.endsWith("/join") && code.startsWith("T")) {
    const team = await db.prepare("SELECT 1 AS ok FROM tactics_team_rooms WHERE code=?").bind(code).first().catch(() => null);
    if (team) return response({ error: { code: "TEAM_ROOM", message: "Ese código es de una Batalla por Equipos 2v2. Entra desde Jugar → Batalla por Equipos." } }, 409);
  }
  const headers = new Headers({
    "Content-Type": "application/json",
    "X-Pvp-User": String(caller.userId),
    "X-Pvp-Name": encodeURIComponent(caller.username),
  });
  // SEC-002: the room binds its connection ticket to this session (internal header only; the
  // room has no public route, so a client can never set it).
  if (caller.sid) headers.set("X-Pvp-Session", caller.sid);
  if (
    create ||
    path.endsWith("/join") ||
    path.endsWith("/loadout") ||
    path.endsWith("/ready") ||
    path.endsWith("/rematch")
  ) {
    const own = await serverLoadout(env, caller, body.heroId, body.deckId);
    if (own instanceof Response) return own;
    // Server-owned: whatever the client sent is overwritten (cards come from the stored deck).
    body.loadout = own.loadout;
    body.avatarId = own.avatarId;
    body.frameId = own.frameId;
    body.titleId = own.titleId;
    body.crestId = own.crestId;
    body.badgeId = own.badgeId;
  }
  headers.set(
    "X-Pvp-Client-Release",
    new URL(request.url).searchParams.get("clientRelease") ?? "",
  );
  headers.set(
    "X-Pvp-Bot-Protocol",
    new URL(request.url).searchParams.get("botProtocol") ?? "",
  );
  headers.set('X-Pvp-Legendary',new URL(request.url).searchParams.get('legendaryProtocol')??'');
  headers.set('X-Pvp-Negation',new URL(request.url).searchParams.get('responseProtocol')??'');
  headers.set('X-Pvp-Readiness',new URL(request.url).searchParams.get('readinessProtocol')??'');
  const room = env.PVP_ROOMS.get(env.PVP_ROOMS.idFromName(code));
  try{return await room.fetch(
    new Request("https://room/" + path.split("/").pop(), {
      method: "POST",
      headers,
      body: JSON.stringify({ ...body, code }),
    }),
  );}catch(e){if(e instanceof Error&&e.message.includes('PROTECTION_UNAVAILABLE'))return response({error:{code:'PROTECTION_UNAVAILABLE',message:'No se puede comprobar la disponibilidad Ranked. Reintenta.'}},503);throw e;}
}

/**
 * The caller's legal PvP loadout + public frame, from the stored profile only (casual and ranked).
 * `deckId` names one of the caller's decks for that champion (default deck when omitted); the
 * cards are a snapshot of that deck right now, so later edits never reach a resolved loadout.
 */
export async function serverLoadout(
  env: Env,
  caller: { userId: number; username: string },
  heroId: unknown,
  deckId?: unknown,
): Promise<
  | {
      loadout: Loadout;
      avatarId?: string | null;
      frameId: string | null;
      titleId: string | null;
      crestId: string | null;
      badgeId: string | null;
    }
  | Response
> {
  const db = env.DB;
  const record = await loadPlayer(db, caller.userId, PVP_CONTENT);
  if (!record)
    return response({ error: { message: "Crea tu perfil primero." } }, 404);
  if (!championAllowed(heroId, env, caller.username))
    return response(
      { error: { message: "Este campeón todavía no está disponible." } },
      403,
    );
  if (typeof heroId !== "string" || !isChampionUnlocked(record.profile, heroId))
    return response(
      { error: { message: "Todavía no has desbloqueado este campeón." } },
      403,
    );
  if (
    deckId !== undefined &&
    deckId !== null &&
    (typeof deckId !== "string" || !DECK_ID_PATTERN.test(deckId))
  )
    return response(
      { error: { code: "UNKNOWN_DECK", message: "Ese mazo no existe." } },
      404,
    );
  let loadout: Loadout;
  try {
    loadout = validateLoadout(record.profile, heroId, PVP_CONTENT, deckId);
  } catch (e) {
    // Another account's or another champion's deck is not in this champion's list.
    if (e instanceof Error && e.message === "UNKNOWN_DECK")
      return response(
        { error: { code: "UNKNOWN_DECK", message: "Ese mazo no existe." } },
        404,
      );
    // PvP takes no legacy transition: exactly 40 legal cards, checked against the stored profile.
    const hero = heroProfile(record.profile, heroId, PVP_CONTENT);
    const deck = (
      (typeof deckId === "string" && hero.decks.find((d) => d.id === deckId)) ||
      activeDeck(hero)
    ).cards;
    const status = deckStatus(
      deck,
      heroId,
      ownedFor(record.profile, heroId, PVP_CONTENT),
      PVP_CONTENT,
      DECK_RULES,
    );
    const message =
      status.totalCards !== status.requiredCards
        ? `Tu mazo tiene ${status.totalCards}/${status.requiredCards} cartas. Complétalo en el Constructor de mazos para jugar PvP.`
        : "Campeón o mazo inválido.";
    return response(
      {
        error: {
          code: "INVALID_DECK",
          message,
          totalCards: status.totalCards,
          requiredCards: status.requiredCards,
        },
      },
      422,
    );
  }
  return {
    loadout,
    avatarId: profileAvatar(
      (
        await db
          .prepare(
            "SELECT avatar_id FROM tactics_profile_avatars WHERE user_id = ?",
          )
          .bind(caller.userId)
          .first<{ avatar_id: string }>()
      )?.avatar_id,
    ).id,
    ...(await equippedPublic(db, caller.userId)),
    titleId: masteryAllowed(env, caller.username)
      ? await equippedTitle(db, caller.userId)
      : null,
  };
}

/** A ranked room's two seats, resolved by the queue (outer Worker) from D1. */
export interface RankedSeat {
  avatarId?: string | null;
  id: number;
  name: string;
  loadout: Loadout;
  frameId: string | null;
  titleId: string | null;
  crestId: string | null;
  badgeId: string | null;
  rp: number;
}

export class PvPMatchRoom {
  private room: Room | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private ctx: RoomContext,
    private env: Env,
  ) {
    ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get<Room>("room")) ?? null;
    });
  }
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn).catch(async (error) => {
      this.room = (await this.ctx.storage.get<Room>("room")) ?? this.room;
      if(this.room?.preparation?.phase==='PREPARING'&&error instanceof Error&&/D1_ERROR|SQLITE_|storage operation/i.test(error.message)){this.room.preparation.serverFault=true;await this.ctx.storage.put('room',this.room);}
      throw error;
    });
    this.queue = p.catch(() => {});
    return p;
  }
  private async save(extra: Record<string, unknown> = {}) {
    const persist = async (storage: Storage) => {
      await Promise.all(
        Object.entries({ room: this.room, ...extra }).map(([key, value]) =>
          storage.put(key, value),
        ),
      );
    };
    const r = this.room!;
    if (r.bot) {
      const active =
        !!r.game &&
        !preparationBlocks(r.preparation) &&
        !r.result &&
        r.game.duel?.active === 1 &&
        !r.game.pendingCast &&
        r.members[0]?.offlineAt === null;
      if (active && r.bot.turn !== r.game!.duel!.turns) {
        r.bot.turn = r.game!.duel!.turns;
        r.bot.actions = 0;
        r.bot.cpuMs = 0;
        r.bot.nodes = 0;
        r.bot.pacingCreditMs = 0;
        delete r.bot.pendingEnd;
        r.bot.nextDecisionAt = null;
        r.bot.nextDelayMs = botPause(
          "first",
          r.bot.identity.seed,
          r.bot.turn,
          0,
        );
      }
      if (active && r.bot.nextDecisionAt === null) {
        const delay =
          r.bot.nextDelayMs ??
          botPause(
            r.bot.pendingEnd ? "end" : r.bot.actions ? "normal" : "first",
            r.bot.identity.seed,
            r.bot.turn,
            r.bot.actions,
          );
        const credit = pacingCredit(delay, r.bot.pacingCreditMs ?? 0);
        r.bot.pacingCreditMs = (r.bot.pacingCreditMs ?? 0) + credit;
        if (r.deadline !== null) r.deadline += credit;
        r.bot.nextDecisionAt = Date.now() + delay;
        delete r.bot.nextDelayMs;
      }
      if (!active) {
        r.bot.nextDecisionAt = null;
        if (r.result || r.game?.duel?.active !== 1) {
          delete r.bot.pendingEnd;
          delete r.bot.nextDelayMs;
        }
      }
    }
    if (this.ctx.storage.transaction)
      await this.ctx.storage.transaction(persist);
    else await persist(this.ctx.storage);
    const times = [
      r.expiresAt,
      r.deadline,
      r.preparation?.phase==='PREPARING'?r.preparation.deadline:null,
      r.game?.pendingCast?.deadline ?? null,
      r.bot?.nextDecisionAt ?? null,
      ...(r.game
        ? r.members.every((m) => m.offlineAt !== null)
          ? [Math.max(...r.members.map((m) => m.offlineAt! + 60000))]
          : r.members.map((m) =>
              m.offlineAt === null ? null : m.offlineAt + 60000,
            )
        : []),
    ].filter((x): x is number => x !== null);
    if (!r.result) await this.ctx.storage.setAlarm(Math.min(...times));
  }
  private view(seat: number, events: GameEvent[] = []) {
    const r = this.room!;
    const game = r.game ? duelView(r.game, seat as 0 | 1, PVP_CONTENT) : null;
    // Older persisted windows retain their deadline; only their public wire view is enriched.
    if (game?.responseWindow && r.game?.pendingCast && !game.responseWindow.announcement) {
      const pending = r.game.pendingCast;
      const caster = r.game.units.find(u => u.id === pending.casterId);
      game.responseWindow.announcement = {
        card: structuredClone(worldFrozenCard(PVP_CONTENT.cards[pending.cardId]!, caster)),
        paidEnergy: pending.paidEnergy,
        target: pending.target ? {...pending.target} : null,
        ...(pending.secondary ? {secondary: {...pending.secondary}} : {}),
      };
      game.responseWindow.durationMs = pending.durationMs ?? responseDuration(r.responseProtocol);
    }
    return {
      mode: r.mode ?? "DUEL",
      mapId: r.mapId ?? "classic",
      customMap: r.customMap ? { ref: r.customMap.ref, name: r.customMap.name, revision: r.customMap.revision, map: r.customMap.map } : null,
      code: r.code,
      // Stable per match for both seats (cosmetic dialogue variant + "intro already shown").
      matchId: r.matchId,
      version: r.version,
      expiresAt: r.expiresAt,
      deadline: r.deadline,
      ...(r.preparation?{preparation:{id:r.preparation.id,phase:r.preparation.phase,deadline:r.preparation.deadline,activeAt:r.preparation.activeAt,ready:r.preparation.readySeats.includes(seat)}}:{}),
      seat,
      members: r.members.map((m, memberSeat) => ({
        name: m.name,
        ...(m.kind === "BOT" ? { kind: "BOT" as const } : {}),
        heroId: m.loadout.heroId,
        ...(memberSeat === seat ? { deckId: m.loadout.deckId } : {}),
        avatarId: m.avatarId ?? null,
        frameId: m.frameId ?? null,
        titleId: m.titleId ?? null,
        crestId: m.crestId ?? null,
        badgeId: m.badgeId ?? null,
        ready: m.ready,
        connected: m.offlineAt === null,
      })),
      result: r.result
        ? {
            winner: r.members.findIndex((m) => m.id === r.result!.winner),
            reason: r.result.reason,
          }
        : null,
      // Public per seat: RP at match start (rank is derived client-side) + the applied delta.
      bot: r.bot
        ? {
            // SEC-004: public DTO only; the room keeps the full identity for the bot itself.
            identity: publicBotIdentity(r.bot.identity),
            policy: r.bot.policy,
            outcome: r.bot.outcome,
          }
        : null,
      ranked: r.ranked
        ? {
            rp: r.ranked.rp,
            outcome: r.ranked.outcome ? (r.ranked.outcome[seat] ?? null) : null,
          }
        : null,
      game,
      events: r.game ? duelEvents(r.game, seat as 0 | 1, events) : [],
    };
  }
  private broadcast(events: GameEvent[] = []) {
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment(),
        seat = attachment.seat;
      if (this.room && !canRunRoomRules(this.room)) {
        ws.close(1012, "ROOM_RULES_UNAVAILABLE");
        continue;
      }
      if (this.room?.bot && attachment.botProtocol !== BOT_POLICY_VERSION) {
        ws.close(1008, "CLIENT_UPDATE_REQUIRED");
        continue;
      }
      if(this.room?.bot?.identity.legendaryBoss && attachment.legendaryProtocol!==LEGENDARY_PROTOCOL){ws.close(1008,'CLIENT_UPDATE_REQUIRED');continue;}
      if (
        this.room?.contentRelease &&
        !supportsRoomRelease(attachment.clientRelease, this.room.contentRelease)
      ) {
        ws.close(1008, "CLIENT_UPDATE_REQUIRED");
        continue;
      }
      // SEC-002: a socket without a verified session (attachment from a Worker before Security
      // Hardening, kept across a deploy by hibernation) never receives private state: it is asked
      // to renew; the client reconnects through an authenticated ticket within the normal window.
      if (!attachment.sid) {
        try { ws.close(SESSION_RENEW_CLOSE, "SESSION_RENEW_REQUIRED"); } catch { /* already closed */ }
        continue;
      }
      try {
        ws.send(
          JSON.stringify({ type: "snapshot", ...this.view(seat, events) }),
        );
      } catch {
        /* close event schedules reconnect */
      }
    }
  }
  private async expireLobbyRegistration(now: number) {
    const r = this.room!,
      db = this.env.DB,
      update = db
        .prepare("UPDATE tactics_pvp_rooms SET expires_at=? WHERE code=?")
        .bind(now, r.code);
    // Exact room identity: a late cleanup must never delete a new room's reservation.
    await db.batch([
      update,
      db.prepare("DELETE FROM tactics_match_reservations WHERE room_code=?").bind(r.code),
      ...(r.bot?[db.prepare("UPDATE tactics_ranked_bot_encounters SET finished_at=COALESCE(finished_at,?) WHERE room_code=?").bind(now,r.code)]:[]),
    ]);
  }
  private async cancelPreparation(now:number,actor?:number){
    const r=this.room!,p=r.preparation;
    if(!p||p.phase==='ACTIVE')return;
    if(p.phase==='PREPARING'){
      const suppressed=this.env.RELEASE2_MAINTENANCE==='1'||this.env.CONTENT_RELEASE_DRAIN==='1'||p.serverFault;
      let seats:number[]=[];let kind:ProtectionEvent['kind']='VOLUNTARY';
      if(r.ranked&&!suppressed){
        if(actor!==undefined)seats=[actor];
        else if(now>=p.deadline){kind='PREVENTIVE';const humans=r.members.flatMap((m,i)=>m.kind==='BOT'?[]:[i]);const unready=humans.filter(i=>!p.readySeats.includes(i));if(unready.length===1&&(r.bot||humans.some(i=>p.readySeats.includes(i))))seats=unready;}
      }
      p.protectionEvents=seats.filter(i=>r.members[i]?.kind!=='BOT').map(i=>({userId:r.members[i]!.id!,event:{id:r.matchId+':terminal:'+i,room:r.code,at:now,kind}}));
    }
    if(abortPreparation(p,now)){
      r.deadline=null;r.game=null;r.expiresAt=now;r.version++;p.readySeats=[];
      if(r.bot)r.bot.nextDecisionAt=null;
      // Durable cancellation intent precedes D1 cleanup. If a later write fails,
      // recovery can only retry cancellation, never acknowledge/start this match.
      await this.save();
    }
    // Register before releasing D1 reservations: a new search cannot race past the policy.
    // The durable outbox remains until success; duplicate RPCs do not extend a cooldown.
    try{for(const item of p.protectionEvents??[])await protectionRpc(this.env,item.userId,item.event);}catch{await this.ctx.storage.setAlarm(Date.now()+1000);throw Error('PROTECTION_UNAVAILABLE');}
    // One atomic D1 batch; safe to replay after a DO restart or partial failure.
    await this.expireLobbyRegistration(r.expiresAt);
    await this.ctx.storage.delete?.('initial:'+r.matchId);
    await this.ctx.storage.deleteAlarm();
  }

  private async finish(
    winner: number,
    reason: string,
    extra: Record<string, unknown> = {},
  ) {
    const r = this.room!;
    if (r.result) return;
    r.result = {
      winner: winner < 0 ? 0 : r.members[winner]!.id,
      loser: winner < 0 ? 0 : r.members[1 - winner]!.id,
      reason,
      finishedAt: Date.now(),
    };
    r.deadline = null;
    r.version++;
    await this.save(extra);
    await this.ctx.storage.setAlarm(Date.now() + 5000);
    await this.recordResult();
    await this.ctx.storage.deleteAlarm();
  }
  private async recordResult() {
    const r = this.room!,
      result = r.result;
    if (!result) return;
    if (r.bot) {
      const human = r.members[0]!;
      const outcome =
        result.reason === "BOT_SERVER_ERROR"
          ? "SERVER_ERROR"
          : result.winner === human.id
            ? "WIN"
            : result.winner === 0
              ? "DRAW"
              : ["ABANDONED", "OPPONENT_DISCONNECTED", "SURRENDER"].includes(
                    result.reason,
                  )
                ? "ABANDON"
                : "LOSS";
      await this.env.DB.batch([
        this.env.DB.prepare(
          "UPDATE tactics_pvp_rooms SET finished_at=? WHERE code=?",
        ).bind(result.finishedAt, r.code),
        ...botSettlementStatements(this.env.DB, {
          matchId: r.matchId,
          userId: human.id!,
          heroId: human.loadout.heroId,
          bot: r.bot.identity,
          outcome,
          now: result.finishedAt,
          valid:
            (r.game?.round ?? 0) >= 2 &&
            result.finishedAt - (r.startedAt ?? result.finishedAt) >= 30_000,
          policy: r.bot.policy,
        }),
      ]);
      r.bot.outcome = await botResult(this.env.DB, r.matchId,r.bot.policy.winRp);
      await this.ctx.storage.put("room", r);
      return;
    }
    const db = this.env.DB,
      [a, b] = r.members as [Member, Member];
    // One transaction, every insert idempotent on match_id: a repeated finish (alarm retry,
    // rematch, reconnect, DO restart) never duplicates the match or its history rows.
    await db.batch([
      db
        .prepare("UPDATE tactics_pvp_rooms SET finished_at=? WHERE code=?")
        .bind(result.finishedAt, r.code),
      db
        .prepare(
          "INSERT INTO tactics_pvp_matches (match_id,player_a,player_b,champion_a,champion_b,winner,loser,reason,created_at,finished_at,command_count,first_player,mode,score_a,score_b,rounds,map_id,started_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(match_id) DO NOTHING",
        )
        .bind(
          r.matchId,
          a.id!,
          b.id!,
          a.loadout.heroId,
          b.loadout.heroId,
          result.winner!,
          result.loser!,
          result.reason,
          r.createdAt,
          result.finishedAt,
          r.commandCount,
          r.firstPlayer,
          r.mode ?? "DUEL",
          r.game?.dominion?.scores[0] ?? null,
          r.game?.dominion?.scores[1] ?? null,
          r.game?.round ?? 0,
          r.mapId ?? "classic",
          r.startedAt ?? null,
        ),
      ...matchPlayerStatements(db, {
        matchId: r.matchId,
        // Arcane Map Builder: visible in history, kept out of general/competitive stats.
        mode: isCustomMapRef(r.mapId) ? CUSTOM_HISTORY_MODE : r.mode ?? "DUEL",
        players: [
          { id: a.id!, champion: a.loadout.heroId },
          { id: b.id!, champion: b.loadout.heroId },
        ],
        winner: result.winner!,
        loser: result.loser!,
        reason: result.reason,
        rounds: r.game?.round ?? 0,
        startedAt: r.startedAt ?? null,
        finishedAt: result.finishedAt,
      }),
      // Champion Mastery XP for the champion each player used (separate from RP, same batch).
      // Arcane Map Builder: custom arenas never grant progression (official maps unchanged).
      ...(r.members.every((m) => masteryAllowed(this.env, m.name)) && !isCustomMapRef(r.mapId)
        ? pvpMastery(db, {
            matchId: r.matchId,
            ranked: !!r.ranked,
            players: [
              { id: a.id!, heroId: a.loadout.heroId },
              { id: b.id!, heroId: b.loadout.heroId },
            ],
            winner: result.winner!,
            reason: result.reason,
            rounds: r.game?.round ?? 0,
            finishedAt: result.finishedAt,
          })
        : []),
      ...(r.ranked
        ? rankedResultStatements(db, {
            matchId: r.matchId,
            players: [a.id!, b.id!],
            winner: result.winner!,
            reason: result.reason,
            finishedAt: result.finishedAt,
          })
        : []),
      // Reward Track: every reward the new peak reaches, once (0025; after the RP rows above).
      ...(r.ranked
        ? rankedTrackResultStatements(
            db,
            [a.id!, b.id!],
            r.matchId,
            result.finishedAt,
          )
        : []),
      // Premium Track: same peak, pass holders only (0027; skipped while the pass is unconfigured).
      ...(r.ranked && premiumConfigured(this.env)
        ? premiumResultStatements(
            db,
            [a.id!, b.id!],
            r.matchId,
            result.finishedAt,
          )
        : []),
    ]);
    if (r.ranked && !r.ranked.outcome) {
      r.ranked.outcome = await rankedOutcomes(db, r.matchId, [a.id!, b.id!]);
      await this.ctx.storage.put("room", this.room);
    }
  }
  fetch(request: Request): Promise<Response> {
    return this.serial(async () => {
      const path = new URL(request.url).pathname;
      if (this.room && !canRunRoomRules(this.room))
        return response({error:{code:"ROOM_RULES_UNAVAILABLE",message:"La partida necesita su versión original del servidor. Su estado se conserva; no inicies otra para reemplazarla."}},503);
      if (path === "/socket") return this.socket(request);
      if ((this.env.CONTENT_RELEASE_DRAIN === "1" || this.env.RELEASE2_MAINTENANCE === "1") && ["/create","/bot-create","/ranked-create","/join","/ready","/rematch"].includes(path))
        return response({error:{code:"CONTENT_DRAINING",message:"Las partidas activas continúan; no se inician nuevas."}},503);
      const id = Number(request.headers.get("X-Pvp-User"));
      if (!Number.isSafeInteger(id) || id <= 0)
        return response({ error: { message: "No autorizado." } }, 401);
      const body = (await request.json()) as Record<string, unknown>,
        now = Date.now();
      // Private Worker→DO operation. A tombstone also defeats a delayed bot-create request.
      if (path === "/cancel-bot-search") {
        if (
          this.room &&
          (!this.room.bot || this.room.members[0]?.id !== id || this.room.game)
        )
          return response({}, 409);
        await this.ctx.storage.put("cancelledBotSearch", id);
        if (this.room) {
          this.room.expiresAt = now;
          await this.expireLobbyRegistration(now);
          await this.save();
        }
        return response({ cancelled: true });
      }
      if (path === "/create" && !this.room) {
        const customMap = body.customMapDef as Room["customMap"] | undefined;
        this.room = {
          mode: customMap ? "DUEL" : body.mode === "DOMINION" ? "DOMINION" : "DUEL",
          mapId: customMap ? customMap.ref : pvpMap(
            body.mapId ?? "classic",
            body.mode === "DOMINION" ? "DOMINION" : "DUEL",
          ).id,
          ...(customMap ? { customMap } : {}),
          matchId: crypto.randomUUID(),
          firstPlayer: 0,
          code: String(body.code),
          createdAt: now,
          expiresAt: now + 30 * 60000,
          version: 1,
          members: [
            {
              id,
              name: decodeURIComponent(request.headers.get("X-Pvp-Name")!),
              loadout: body.loadout as Loadout,
              ready: false,
              offlineAt: now,
              avatarId: (body.avatarId as string | null) ?? null,
              frameId: (body.frameId as string | null) ?? null,
              titleId: (body.titleId as string | null) ?? null,
              crestId: (body.crestId as string | null) ?? null,
              badgeId: (body.badgeId as string | null) ?? null,
            },
          ],
          game: null,
          deadline: null,
          result: null,
          commandCount: 0,
          ticket: {},
          rematch: [],
        };
        // SEC-005: the authored-room quota is enforced by the same statement that reserves the
        // room (one D1 write = one serialized SQLite transaction), so concurrent creations can
        // never exceed it. Same limit and same counting rule as the outer pre-check.
        const customRef = this.room.customMap ? parseCustomMapRef(this.room.customMap.ref) : null;
        if (customRef)
          // Arcane Map Builder: quota + exact-revision reservation in ONE statement. Pruning (another
          // serialized write) either already removed it — nothing is inserted — or must respect it.
          await this.env.DB.prepare(
            `INSERT INTO tactics_pvp_rooms (code,player_a,created_at,expires_at,map_ref) SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM tactics_pvp_rooms WHERE player_a=? AND expires_at>? AND finished_at IS NULL) < ? AND ${RESERVABLE_REVISION} ON CONFLICT(code) DO NOTHING`,
          )
            .bind(this.room.code, id, now, this.room.expiresAt, this.room.customMap!.ref, id, now, AUTHORED_ROOM_LIMIT, customRef.mapId, customRef.revision)
            .run();
        else
        await this.env.DB.prepare(
          "INSERT INTO tactics_pvp_rooms (code,player_a,created_at,expires_at) SELECT ?,?,?,? WHERE (SELECT count(*) FROM tactics_pvp_rooms WHERE player_a=? AND expires_at>? AND finished_at IS NULL) < ? ON CONFLICT(code) DO NOTHING",
        )
          .bind(this.room.code, id, now, this.room.expiresAt, id, now, AUTHORED_ROOM_LIMIT)
          .run();
        const reserved = await this.env.DB.prepare(
          "SELECT player_a FROM tactics_pvp_rooms WHERE code=?",
        )
          .bind(this.room.code)
          .first<{ player_a: number }>();
        if (reserved?.player_a !== id) {
          // Nothing was stored for this room: no reservation, alarm or member state to clean up.
          const custom = this.room.customMap;
          this.room = null;
          if (custom && customRef) {
            const still = await this.env.DB.prepare(`SELECT 1 AS ok WHERE ${RESERVABLE_REVISION}`).bind(customRef.mapId, customRef.revision).first();
            if (!still)
              return response({ error: { code: "CUSTOM_MAP_UNAVAILABLE", message: "Esa revisión del mapa ya no está disponible. Vuelve a elegir el mapa." } }, 409);
          }
          return response(
            { error: { message: "Cierra tus salas pendientes primero." } },
            429,
          );
        }
        await this.save();
      }
      if (path === "/bot-create") {
        if (await this.ctx.storage.get("cancelledBotSearch"))
          return response({}, 409);
        if (this.room)
          return this.room.members[0]?.id === id && this.room.bot
            ? response({ code: this.room.code, matchId: this.room.matchId })
            : response({}, 409);
        const human = body.human as RankedSeat,
          bot = body.bot as BotIdentity;
        if (
          human.id !== id ||
          (!(isStandardBotChampion(bot.heroId) && !bot.legendaryBoss && championAllowed(bot.heroId,this.env,"")) && !(isBossId(bot.legendaryBoss) && bot.heroId===bot.legendaryBoss && bot.selectionId))
        )
          return response({}, 400);
        const now = Date.now(),
          code = String(body.code);
        const existing = await this.env.DB.prepare(
          "SELECT match_id,created_at FROM tactics_ranked_bot_encounters WHERE room_code=? AND user_id=?",
        )
          .bind(code, id)
          .first<{ match_id: string; created_at: number }>();
        if (
          !existing &&
          (await this.env.DB.prepare(
            "SELECT code FROM tactics_pvp_rooms WHERE code=?",
          )
            .bind(code)
            .first())
        )
          return response({}, 409);
        const matchId = existing?.match_id ?? crypto.randomUUID();
        const loadout: Loadout = {
          heroId: bot.heroId,
          cards: bot.legendaryBoss ? [] : botDeck(rankedBotCatalog(PVP_CONTENT, this.env), bot),
        };
        this.room = {
          mode: "DUEL",
          mapId: "classic",
          matchId,
          firstPlayer: 0,
          code,
          createdAt: now,
          expiresAt: now + RANKED_RULES.lobbyMs,
          version: 1,
          members: [
            {
              id: human.id,
              kind: "HUMAN",
              name: human.name,
              avatarId: (human as { avatarId?: string }).avatarId ?? null,
              loadout: human.loadout,
              ready: false,
              offlineAt: now,
            },
            {
              id: null,
              kind: "BOT",
              avatarId: bot.legendaryBoss ? null : botChampionAvatar(bot.heroId),
              name: bot.name,
              loadout,
              ready: true,
              offlineAt: null,
              clientRelease: CONTENT_RELEASE,
            },
          ],
          game: null,
          deadline: null,
          result: null,
          commandCount: 0,
          ticket: {},
          rematch: [],
          ranked: { rp: [human.rp, 0], outcome: null },
          bot: {
            identity: bot,
            policy: body.policy as typeof BOT_POLICY,
            nextDecisionAt: null,
            turn: -1,
            actions: 0,
            errors: 0,
            cpuMs: 0,
            outcome: null,
          },
        };
        await this.env.DB.batch([
          this.env.DB.prepare(
            "INSERT INTO tactics_pvp_rooms(code,player_a,created_at,expires_at) VALUES(?,?,?,?) ON CONFLICT(code) DO NOTHING",
          ).bind(code, id, now, this.room.expiresAt),
          this.env.DB.prepare(
            "INSERT INTO tactics_ranked_bot_encounters(match_id,user_id,room_code,bot_json,policy_json,hero_id,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(match_id) DO NOTHING",
          ).bind(
            matchId,
            id,
            code,
            JSON.stringify({ ...bot, cards: loadout.cards }),
            JSON.stringify(body.policy),
            human.loadout.heroId,
            now,
          ),
        ]);
        await this.save();
        return response({ code, matchId });
      }
      if (path === "/ranked-create") {
        // Internal only (the public route whitelist never forwards it): the queue already paired
        // both accounts and resolved their loadouts; nobody else can ever join this room.
        if (this.room)
          return response({ error: { message: "Sala ocupada." } }, 409);
        const seats = body.seats as [RankedSeat, RankedSeat];
        const mapId = pvpMap(body.mapId ?? "classic", "DUEL").id;
        this.room = {
          mode: "DUEL",
          mapId,
          matchId: crypto.randomUUID(),
          firstPlayer: 0,
          code: String(body.code),
          createdAt: now,
          expiresAt: now + RANKED_RULES.lobbyMs,
          version: 1,
          members: seats.map((s) => ({
            id: s.id,
            name: s.name,
            loadout: s.loadout,
            ready: false,
            offlineAt: now,
            avatarId: s.avatarId ?? null,
            frameId: s.frameId,
            titleId: s.titleId,
            crestId: s.crestId,
            badgeId: s.badgeId,
          })),
          game: null,
          deadline: null,
          result: null,
          commandCount: 0,
          ticket: {},
          rematch: [],
          ranked: { rp: [seats[0].rp, seats[1].rp], outcome: null },
        };
        await this.env.DB.prepare(
          "INSERT INTO tactics_pvp_rooms (code,player_a,player_b,created_at,expires_at) VALUES (?,?,?,?,?)",
        )
          .bind(
            this.room.code,
            seats[0].id,
            seats[1].id,
            now,
            this.room.expiresAt,
          )
          .run();
        await this.save();
        return response({ code: this.room.code, matchId: this.room.matchId });
      }
      const r = this.room;
      if (!r || r.expiresAt <= now)
        return response(
          { error: { message: "Sala inexistente o vencida." } },
          404,
        );
      // Invite recovery (server-internal only): the room must still be EXACTLY what the invitation
      // announced — same mode and same map / exact custom revision. Checked here, inside this
      // serialized Durable Object operation and before anyone is added, so no map change can slip
      // between the check and the admission. A mismatch changes nothing in the room.
      const expected = body.inviteExpect as { mode?: unknown; mapId?: unknown } | undefined;
      if (expected && (expected.mode !== (r.mode ?? "DUEL") || expected.mapId !== (r.mapId ?? "classic")))
        return response({ error: { code: "INVITE_MAP_CHANGED", message: "La sala ya no usa el mapa de esta invitación." } }, 409);
      let seat = r.members.findIndex((m) => m.id === id);
      if (path === "/join" && seat < 0) {
        if (r.members.length === 2 || r.game || r.result)
          return response({ error: { message: "Sala llena." } }, 409);
        r.members.push({
          id,
          name: decodeURIComponent(request.headers.get("X-Pvp-Name")!),
          loadout: body.loadout as Loadout,
          ready: false,
          offlineAt: now,
          avatarId: (body.avatarId as string | null) ?? null,
          frameId: (body.frameId as string | null) ?? null,
          titleId: (body.titleId as string | null) ?? null,
          crestId: (body.crestId as string | null) ?? null,
          badgeId: (body.badgeId as string | null) ?? null,
        });
        seat = 1;
        r.version++;
        await this.env.DB.prepare(
          "UPDATE tactics_pvp_rooms SET player_b=? WHERE code=?",
        )
          .bind(id, r.code)
          .run();
        await this.save();
        this.broadcast();
      }
      if (seat < 0)
        return response(
          { error: { message: "No perteneces a esta sala." } },
          403,
        );
      if(r.bot?.identity.legendaryBoss && path!=='/leave' && request.headers.get('X-Pvp-Legendary')!==LEGENDARY_PROTOCOL)return response({error:{code:'CLIENT_UPDATE_REQUIRED',message:'Actualiza para continuar el encuentro legendario.'}},426);
      if (r.contentRelease && path !== "/leave" && !supportsRoomRelease(request.headers.get("X-Pvp-Client-Release") ?? undefined,r.contentRelease))
        return response({error:{code:"CLIENT_UPDATE_REQUIRED",message:"Esta partida requiere recargar el juego."}},426);
      if (
        r.bot &&
        path !== "/leave" &&
        request.headers.get("X-Pvp-Bot-Protocol") !== BOT_POLICY_VERSION
      )
        return response(
          {
            error: {
              code: "CLIENT_UPDATE_REQUIRED",
              message:
                "Esta partida IA requiere actualizar la página. Tu resultado se conserva.",
            },
          },
          409,
        );
      if (r.responseProtocol === INFORMED_RESPONSE_PROTOCOL && path !== '/leave' && request.headers.get('X-Pvp-Negation') !== INFORMED_RESPONSE_PROTOCOL)
        return response({error:{code:'CLIENT_UPDATE_REQUIRED',message:'Recarga para recuperar esta ventana de respuesta.'}},409);
      if (path === "/connect") {
        // SEC-002: a ticket always carries a session identity confirmed as stored (B4/B5). Without
        // it the client's reconnect loop retries; the seat, match and reconnection window are kept.
        const sid = request.headers.get("X-Pvp-Session");
        if (!sid) return response({ error: SESSION_BINDING_RETRY }, 503);
        const ticket = secret();
        r.ticket = Object.fromEntries(
          Object.entries(r.ticket).filter(([, v]) => v.expires > now),
        );
        r.ticket[ticket] = { seat, expires: now + 30000, sid };
        await this.save();
        return response({ ticket, code: r.code, clientRelease: r.contentRelease ?? CONTENT_RELEASE });
      }
      if (path === "/loadout" || path === "/ready") {
        if(path==='/ready'&&request.headers.get('X-Pvp-Readiness')!==READINESS_PROTOCOL)return response({error:{code:'CLIENT_UPDATE_REQUIRED',message:'Recarga el juego para preparar el combate.'}},409);
        if(r.preparation?.phase==='ABORTED')return response({error:{code:'PREPARATION_CANCELLED',message:'La preparación terminó. Inicia una búsqueda nueva.'}},409);
        // «Listo» accepts one exact map revision: custom rooms require it, any client may send it.
        if (path === "/ready" && (r.customMap || body.mapRef !== undefined) && body.mapRef !== (r.mapId ?? "classic"))
          return response({ error: { code: "MAP_CHANGED", message: "El mapa de la sala cambió. Revísalo y confirma de nuevo." } }, 409);
        if (r.game || r.result)
          return response(
            { error: { message: "La partida ya comenzó." } },
            409,
          );
        const member = r.members[seat]!;
        const loadout = body.loadout as Loadout;
        // Ranked: the champion is fixed by the queue ticket (no counter-pick after seeing the rival).
        if (r.ranked && loadout.heroId !== member.loadout.heroId)
          return response(
            {
              error: {
                message:
                  "En clasificatoria el campeón queda fijado al buscar partida.",
              },
            },
            409,
          );
        // …and so is the deck (rooms from older Workers have no deckId: nothing to compare).
        if (
          r.ranked &&
          member.loadout.deckId !== undefined &&
          loadout.deckId !== member.loadout.deckId
        )
          return response(
            {
              error: {
                message:
                  "En clasificatoria el mazo queda fijado al buscar partida.",
              },
            },
            409,
          );
        member.avatarId = (body.avatarId as string | null) ?? null;
        member.frameId = (body.frameId as string | null) ?? null;
        member.titleId = (body.titleId as string | null) ?? null;
        member.crestId = (body.crestId as string | null) ?? null;
        member.badgeId = (body.badgeId as string | null) ?? null;
        if (JSON.stringify(member.loadout) !== JSON.stringify(loadout)) {
          member.loadout = loadout;
          for (const m of r.members) m.ready = false;
        }
        member.responseProtocol = request.headers.get('X-Pvp-Negation') === INFORMED_RESPONSE_PROTOCOL ? INFORMED_RESPONSE_PROTOCOL : undefined;
        member.clientRelease =
          request.headers.get("X-Pvp-Client-Release") ?? undefined;
        member.ready = path === "/ready";
        r.version++;
        if (
          r.members.length === 2 &&
          r.members.every((m) => m.ready && m.offlineAt === null)
        ) {
          if (
            this.env.RELEASE2_CLIENT_REQUIRED === "1" &&
            !compatibleReadySeats(r.members)
          ) {
            for (const m of r.members)
              if (m.clientRelease !== CONTENT_RELEASE) m.ready = false;
            await this.save();
            this.broadcast();
            return response(
              {
                error: {
                  code: "CLIENT_UPDATE_REQUIRED",
                  message:
                    "Ambos jugadores deben recargar el juego y confirmar Listo.",
                },
              },
              409,
            );
          }
          if (this.env.RELEASE2_CLIENT_REQUIRED === "1")
            r.contentRelease = CONTENT_RELEASE;
          r.rulesRelease = r.bot?.identity.legendaryBoss ? LEGENDARY_PROTOCOL : CONTENT_RELEASE;
          r.responseProtocol = negotiateResponseProtocol(r.members);
          if(r.ranked){for(const m of r.members.filter(m=>m.kind!=='BOT')){try{const p=await protectionRpc(this.env,m.id!);if(p.until>Date.now())return response({error:{code:'RANKED_COOLDOWN',message:'Búsqueda Ranked temporalmente restringida'},protection:p},429);}catch{return response({error:{code:'PROTECTION_UNAVAILABLE',message:'No se puede comprobar la disponibilidad Ranked. Reintenta.'}},503);}}}
          r.game = r.bot?.identity.legendaryBoss ? createLegendaryDuel(r.members[0]!.loadout,r.bot.identity.legendaryBoss,r.bot.identity.level,crypto.getRandomValues(new Uint32Array(1))[0]!,PVP_CONTENT) : createDuel(
            r.members.map((m) => m.loadout) as [Loadout, Loadout],
            crypto.getRandomValues(new Uint32Array(1))[0]!,
            r.mode ?? "DUEL",
            r.customMap ? r.customMap.pvp : r.mapId ?? "classic",
            PVP_CONTENT,
            !!r.ranked,
          );
          r.expiresAt = now + 24 * 3600000;
          r.firstPlayer = r.game.duel!.active;
          r.startedAt = null;
          r.preparation = newPreparation(r.matchId,now);
          await this.ctx.storage.put(
            "initial:" + r.matchId,
            structuredClone(r.game),
          );
          r.deadline = null;
          // started_at: social presence (IN_PVP) and invite busy checks (migration 0010).
          await this.env.DB.prepare(
            "UPDATE tactics_pvp_rooms SET expires_at=?, started_at=? WHERE code=?",
          )
            .bind(r.expiresAt, now, r.code)
            .run();
        }
        await this.save();
        this.broadcast();
      }
      if (path === "/map") {
        // Arcane Map Builder: the host changes the arena before the match; every «Listo» resets.
        if (seat !== 0 || r.game || r.result || r.ranked || r.bot || preparationBlocks(r.preparation))
          return response({ error: { code: "MAP_LOCKED", message: "El mapa ya no se puede cambiar." } }, 409);
        const customMap = body.customMapDef as Room["customMap"] | undefined;
        if (customMap && (r.mode ?? "DUEL") !== "DUEL")
          return response({ error: { code: "CUSTOM_MAP_MODE", message: "Los mapas personalizados solo admiten Duelo 1v1." } }, 400);
        const next = customMap ? customMap.ref : pvpMap(body.mapId ?? "classic", r.mode ?? "DUEL").id;
        if (next !== (r.mapId ?? "classic")) {
          // Retention: the room reserves its new custom revision (or releases it) BEFORE its state
          // changes. The reservation is conditional on the revision still existing (atomic vs prune).
          const nextRef = customMap ? parseCustomMapRef(customMap.ref) : null;
          if (customMap && nextRef) {
            await this.env.DB.prepare(`UPDATE tactics_pvp_rooms SET map_ref=? WHERE code=? AND ${RESERVABLE_REVISION}`).bind(customMap.ref, r.code, nextRef.mapId, nextRef.revision).run();
            const held = await this.env.DB.prepare("SELECT map_ref FROM tactics_pvp_rooms WHERE code=?").bind(r.code).first<{ map_ref: string | null }>();
            if (held?.map_ref !== customMap.ref)
              return response({ error: { code: "CUSTOM_MAP_UNAVAILABLE", message: "Esa revisión del mapa ya no está disponible. Vuelve a elegir el mapa." } }, 409);
          } else if (r.customMap)
            await this.env.DB.prepare("UPDATE tactics_pvp_rooms SET map_ref=NULL WHERE code=?").bind(r.code).run();
          r.mapId = next;
          if (customMap) r.customMap = customMap;
          else delete r.customMap;
          for (const m of r.members) m.ready = false;
          r.version++;
          await this.save();
          this.broadcast();
        }
      }
      if (path === "/leave") {
        if(preparationBlocks(r.preparation)){await this.cancelPreparation(now,seat);this.broadcast();}
        else if (r.game && !r.result) {
          // Ranked: walking out of a live match is a confirmed abandon (bigger RP penalty).
          await this.finish(1 - seat, r.ranked ? "ABANDONED" : "SURRENDER");
          this.broadcast();
        } else if (!r.result) {
          r.expiresAt = now;
          r.version++;
          await this.save();
          await this.expireLobbyRegistration(now);
          this.broadcast();
        }
        for (const ws of this.ctx.getWebSockets())
          if (ws.deserializeAttachment().seat === seat) ws.close(1000, "Exit");
      }
      if (path === "/rematch") {
        if (!r.result)
          return response(
            { error: { message: "La partida no terminó." } },
            409,
          );
        if (r.ranked)
          return response(
            {
              error: {
                message:
                  "Las clasificatorias no tienen revancha. Busca otra partida.",
              },
            },
            409,
          );
        r.members[seat]!.loadout = body.loadout as Loadout;
        r.members[seat]!.avatarId = (body.avatarId as string | null) ?? null;
        r.members[seat]!.frameId = (body.frameId as string | null) ?? null;
        r.members[seat]!.titleId = (body.titleId as string | null) ?? null;
        r.members[seat]!.crestId = (body.crestId as string | null) ?? null;
        r.members[seat]!.badgeId = (body.badgeId as string | null) ?? null;
        if (!r.rematch.includes(seat)) r.rematch.push(seat);
        if (r.rematch.length === 2) {
          await this.recordResult();
          r.matchId = crypto.randomUUID();
          r.createdAt = now;
          r.startedAt = null;
          r.expiresAt = now + 30 * 60000;
          r.game = null;
          delete r.preparation;
          r.result = null;
          r.commandCount = 0;
          r.rematch = [];
          for (const m of r.members) m.ready = false;
          await this.env.DB.prepare(
            "UPDATE tactics_pvp_rooms SET finished_at=NULL,started_at=NULL,created_at=?,expires_at=? WHERE code=?",
          )
            .bind(now, r.expiresAt, r.code)
            .run();
        }
        r.version++;
        await this.save();
        this.broadcast();
      }
      return response(this.view(seat));
    });
  }
  private async socket(request: Request): Promise<Response> {
    const r = this.room,
      token = new URL(request.url).searchParams.get("ticket") ?? "",
      t = r?.ticket[token];
    if (!r || !t || t.expires < Date.now() || r.expiresAt < Date.now())
      return response({}, 401);
    // SEC-002: a ticket issued before Security Hardening has no session identity → never opens a
    // socket; the client's reconnect asks the outer Worker for a new (session-bound) ticket.
    if (!t.sid) {
      delete r.ticket[token];
      await this.save();
      return response({ error: { code: "SESSION_RENEW_REQUIRED", message: "Reconectando…" } }, 401);
    }
    if (
      r.game &&
      !preparationBlocks(r.preparation) &&
      !r.result &&
      r.members[t.seat]!.offlineAt !== null &&
      r.members[t.seat]!.offlineAt! + 60000 <= Date.now()
    ) {
      const rival = r.members[1 - t.seat]!;
      if (rival.offlineAt === null)
        await this.finish(1 - t.seat, "OPPONENT_DISCONNECTED");
      else if (rival.offlineAt + 60000 <= Date.now())
        await this.finish(-1, "BOTH_DISCONNECTED");
      else
        return response(
          { error: { message: "Tu ventana de reconexión venció." } },
          410,
        );
    }
    if (
      r.bot &&
      new URL(request.url).searchParams.get("botProtocol") !==
        BOT_POLICY_VERSION
    )
      return response(
        {
          error: {
            code: "CLIENT_UPDATE_REQUIRED",
            message: "Actualiza la página para recuperar la partida IA.",
          },
        },
        409,
      );
    if(r.bot?.identity.legendaryBoss && new URL(request.url).searchParams.get('legendaryProtocol')!==LEGENDARY_PROTOCOL)return response({error:{code:'CLIENT_UPDATE_REQUIRED'}},426);
    if (r.contentRelease && !supportsRoomRelease(new URL(request.url).searchParams.get("clientRelease") ?? undefined, r.contentRelease))
      return response({error:{code:"CLIENT_UPDATE_REQUIRED",message:"Recarga para recuperar esta partida."}},426);
    if(r.responseProtocol === INFORMED_RESPONSE_PROTOCOL && new URL(request.url).searchParams.get('responseProtocol') !== INFORMED_RESPONSE_PROTOCOL)
      return response({error:{code:'CLIENT_UPDATE_REQUIRED',message:'Recarga para recuperar esta ventana de respuesta.'}},426);
    delete r.ticket[token];
    const pair = new (
      globalThis as unknown as {
        WebSocketPair: new () => { 0: Socket; 1: Socket };
      }
    ).WebSocketPair();
    const ws = pair[1];
    this.ctx.acceptWebSocket(ws, [String(t.seat)]);
    ws.serializeAttachment({
      seat: t.seat,
      sid: t.sid ?? null,
      // The session was confirmed when the ticket was issued (at most 30 s before).
      sessionCheckedAt: t.expires - 30000,
      clientRelease:
        new URL(request.url).searchParams.get("clientRelease") ?? undefined,
      legendaryProtocol:new URL(request.url).searchParams.get('legendaryProtocol')??undefined,
      botProtocol:
        new URL(request.url).searchParams.get("botProtocol") ?? undefined,
    });
    r.members[t.seat]!.offlineAt = null;
    r.version++;
    await this.save();
    this.broadcast();
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
    } as ResponseInit);
  }
  private async applyRoomCommand(
    seat: number,
    action: { id: string; version: number; command: Command },
    serverResponse = false,
  ): Promise<boolean> {
    const r = this.room!;
    if (!canRunRoomRules(r)) throw Error("ROOM_RULES_UNAVAILABLE");
    if (!r.game || r.result) throw Error("BATTLE_OVER");
    if(preparationBlocks(r.preparation))throw Error("BATTLE_PREPARING");
    if (
      typeof action.id !== "string" ||
      action.id.length > 80 ||
      !action.id.length
    )
      throw Error("BAD_ACTION_ID");
    const key = "action:" + r.matchId + ":" + seat + ":" + action.id,
      payload = JSON.stringify(action.command);
    const accepted = await this.ctx.storage.get<{ payload: string }>(key);
    if (accepted) {
      if (accepted.payload !== payload) throw Error("ACTION_ID_REUSED");
      return true;
    }
    if (action.version !== r.version) throw Error("STALE_VERSION");
    const response = action.command?.type === 'SILENCE_RESPONSE';
    if (response ? !r.game.pendingCast || r.game.duel!.active === seat || r.game.pendingCast.respondingHeroId !== r.game.duel!.champions[seat] : r.game.duel!.active !== seat) throw Error("NOT_YOUR_TURN");
    if (response && !serverResponse && r.game.pendingCast!.deadline <= Date.now()) {
      await this.ctx.storage.setAlarm(Date.now());
      throw Error('RESPONSE_EXPIRED');
    }
    if (!serverResponse && r.members.some((m) => m.offlineAt !== null))
      throw Error("OPPONENT_DISCONNECTED");
    if (r.deadline !== null && r.deadline <= Date.now()) {
      await this.ctx.storage.setAlarm(Date.now());
      throw Error("TURN_EXPIRED");
    }
    if (!validCommand(action.command)) throw Error("BAD_COMMAND");
    const command = canonicalCommand(action.command);
    const previousResponse = r.game.pendingCast;
    const turnDeadline = r.deadline;
    const previousTurn=r.game.duel!.turns;
    const applied = applyDuel(r.game, command, PVP_CONTENT);
    const botTiming =
      seat === 1 && r.bot
        ? botActionTiming(
            command,
            applied.events,
            PVP_CONTENT,
            r.bot.identity.seed,
            r.game.duel!.turns,
            r.bot.actions,
          )
        : null;
    if (botTiming && r.bot) r.bot.nextDelayMs = botTiming.delayMs;
    r.game = applied.state;
    if (!previousResponse && r.game.pendingCast) {
      r.responseTurnRemainingMs = Math.max(0, (turnDeadline ?? Date.now() + 90000) - Date.now());
      r.deadline = null;
      const pending=r.game.pendingCast;
      pending.deadline = Date.now() + responseDuration(r.responseProtocol);
      pending.durationMs = responseDuration(r.responseProtocol);
    } else if (previousResponse && !r.game.pendingCast) {
      r.deadline = Date.now() + (r.responseTurnRemainingMs ?? 90000);
      delete r.responseTurnRemainingMs;
    }
    r.version++;
    r.commandCount++;
    const writes = {
      [key]: { seat, payload },
      ["command:" + r.matchId + ":" + String(r.commandCount).padStart(8, "0")]:
        {
          seat,
          command,
          version: r.version,
        },
    };
    if (r.game.deferredHandLimitRules===1 ? r.game.duel!.turns!==previousTurn : command.type === "END_TURN")
      r.deadline = Date.now() + 90000 + (botTiming?.visualMs ?? 0);
    if (r.game.outcome) {
      const winner =
        r.game.duel?.winner ?? r.game.dominion?.winner ??
        (r.game.units.some((u) => u.id === r.game!.duel!.champions[0]) ? 0 : 1);
      await this.finish(
        winner,
        r.game.outcome?.reason === "DECK_OUT" ? "DECK_OUT" : r.game.dominion?.winner != null
          ? "DOMINION_SCORE"
          : "CHAMPION_DEFEATED",
        writes,
      );
    } else await this.save(writes);
    this.broadcast(applied.events);
    return false;
  }
  private async legendaryTurn(){
    const r=this.room!;const applied=applyLegendaryTurn(r.game!,PVP_CONTENT);r.game=applied.state;r.version++;r.commandCount++;r.bot!.nextDecisionAt=null;r.bot!.nextDelayMs=1800;r.bot!.errors=0;r.deadline=Date.now()+91800;
    const writes={['command:'+r.matchId+':'+String(r.commandCount).padStart(8,'0')]:{seat:1,command:{type:'SERVER_LEGENDARY_TURN'},version:r.version}};
    if(r.game.outcome){const winner=r.game.duel?.winner??(r.game.units.some(u=>u.id===r.game!.duel!.champions[0])?0:1);await this.finish(winner,r.game.outcome.reason==='ROUND_LIMIT_REACHED'?'ROUND_LIMIT_REACHED':'CHAMPION_DEFEATED',writes);}else await this.save(writes);this.broadcast(applied.events);
  }
  webSocketMessage(ws: Socket, message: string | ArrayBuffer): Promise<void> {
    return this.serial(async () => {
      const attachment = ws.deserializeAttachment(),
        seat = attachment.seat;
      if(this.room?.bot?.identity.legendaryBoss && attachment.legendaryProtocol!==LEGENDARY_PROTOCOL){ws.close(1008,'CLIENT_UPDATE_REQUIRED');return;}
      // Close-only gates (unchanged order): they never send data nor apply anything.
      if (this.room && !canRunRoomRules(this.room)) {
        ws.close(1012, "ROOM_RULES_UNAVAILABLE");
        return;
      }
      if (
        this.room?.contentRelease &&
        !supportsRoomRelease(attachment.clientRelease, this.room.contentRelease)
      ) {
        ws.close(1008, "CLIENT_UPDATE_REQUIRED");
        return;
      }
      if (this.room?.bot && attachment.botProtocol !== BOT_POLICY_VERSION) {
        ws.close(1008, "CLIENT_UPDATE_REQUIRED");
        return;
      }
      // SEC-002: no session identity (legacy attachment) → nothing is applied or answered; renew.
      if (!attachment.sid) {
        try { ws.close(SESSION_RENEW_CLOSE, "SESSION_RENEW_REQUIRED"); } catch { /* already closed */ }
        return;
      }
      // SEC-002: a socket whose session was revoked (logout, recovery, expiry) never acts again.
      // Every protected message (anything but a heartbeat) re-checks its session BEFORE it is
      // applied — zero authorization window — with one indexed point read, inside the serial queue
      // (command order is kept). Heartbeats only re-check every SESSION_RECHECK_MS, which bounds
      // how long an idle revoked socket stays physically open. A D1 error (UNKNOWN) never closes
      // a socket; a protected action is then refused for that message only.
      const checkedNow = Date.now();
      const protectedMessage = !isHeartbeat(message);
      if (protectedMessage || recheckDue(attachment.sessionCheckedAt, checkedNow)) {
        const check = await checkSession(this.env.DB, attachment.sid, checkedNow);
        if (check === "REVOKED") {
          ws.close(SESSION_REVOKED_CLOSE, "SESSION_REVOKED");
          return;
        }
        if (check === "VALID") ws.serializeAttachment({ ...attachment, sessionCheckedAt: checkedNow });
        else if (protectedMessage) {
          try { ws.send(JSON.stringify({ type: "error", code: "SESSION_CHECK_UNAVAILABLE", message: "Reintenta en un momento." })); } catch { /* closed */ }
          return;
        }
      }
      try {
        if (typeof message !== "string" || message.length > 4096)
          throw Error("BAD_COMMAND");
        const action = JSON.parse(message);
        if (action.type === "resync") {
          ws.send(JSON.stringify({ type: "snapshot", ...this.view(seat) }));
          return;
        }
        // Liveness probe: the client compares the authoritative version with what it rendered
        // and resyncs (or reconnects when no pong comes back) — a lost push never sticks.
        if (action.type === "ping") {
          ws.send(
            JSON.stringify({ type: "pong", version: this.room?.version ?? 0 }),
          );
          return;
        }
        const r = this.room!;
        if(action.type==='battle-ready'){
          const p=r.preparation;
          if(!p||action.protocol!==READINESS_PROTOCOL||action.matchId!==r.matchId||r.members[seat]?.kind==='BOT'){ws.send(JSON.stringify({type:'snapshot',...this.view(seat)}));return;}
          const required=r.members.flatMap((m,i)=>m.kind==='BOT'?[]:[i]);
          if(required.some(i=>r.members[i]!.offlineAt!==null)){ws.send(JSON.stringify({type:'snapshot',...this.view(seat)}));return;}
          const outcome=acknowledgePreparation(p,action.matchId,seat,required,Date.now());
          if(outcome==='expired'){await this.cancelPreparation(Date.now());this.broadcast();return;}
          if(outcome==='started'){r.startedAt=p.activeAt!;r.deadline=r.startedAt+90000;await this.env.DB.prepare('UPDATE tactics_pvp_rooms SET started_at=? WHERE code=?').bind(r.startedAt,r.code).run();}
          if(outcome==='started'||outcome==='waiting'){r.version++;await this.save();this.broadcast();}else ws.send(JSON.stringify({type:'snapshot',...this.view(seat)}));
          return;
        }
        if (action.type === "surrender") {
          if(preparationBlocks(r.preparation)){await this.cancelPreparation(Date.now(),seat);this.broadcast();return;}
          if (r.game && !r.result) {
            await this.finish(1 - seat, "SURRENDER");
            this.broadcast();
          }
          return;
        }
        const duplicate = await this.applyRoomCommand(seat, action);
        if (duplicate) {
          ws.send(
            JSON.stringify({
              type: "snapshot",
              ack: action.id,
              ...this.view(seat),
            }),
          );
          return;
        }
        ws.send(
          JSON.stringify({
            type: "ack",
            id: action.id,
            version: this.room!.version,
          }),
        );
      } catch (e) {
        this.room = (await this.ctx.storage.get<Room>("room")) ?? this.room;
        ws.send(
          JSON.stringify({
            type: "error",
            message: e instanceof Error ? e.message : "SERVER_ERROR",
            version: this.room?.version,
          }),
        );
      }
    });
  }
  webSocketClose(ws: Socket): Promise<void> {
    return this.serial(async () => {
      if (this.room && !canRunRoomRules(this.room)) return;
      const seat = ws.deserializeAttachment().seat;
      if (!this.ctx.getWebSockets(String(seat)).some((s) => s !== ws)) {
        this.room!.members[seat]!.offlineAt = Date.now();
        if(this.room!.preparation?.phase==='PREPARING')this.room!.preparation.readySeats=this.room!.preparation.readySeats.filter(s=>s!==seat);
        this.room!.version++;
        await this.save();
        this.broadcast();
      }
    });
  }
  webSocketError(ws: Socket): Promise<void> {
    ws.close(1011, "Connection error");
    return this.webSocketClose(ws);
  }
  alarm(): Promise<void> {
    return this.serial(async () => {
      const r = this.room;
      if (!r) return;
      // No timeout, bot action, settlement or reinterpretation of pre-expansion rules.
      if (!canRunRoomRules(r)) return;
      if (r.result) {
        await this.recordResult();
        await this.ctx.storage.deleteAlarm();
        if (r.ranked) this.broadcast(); // a retried ranked result reaches the open result screens
        return;
      }
      const now = Date.now();
      if(r.preparation?.phase==='ABORTED'){await this.cancelPreparation(now);this.broadcast();return;}
      if(r.preparation?.phase==='PREPARING'){
        if(now>=r.preparation.deadline){await this.cancelPreparation(now);this.broadcast();await this.ctx.storage.deleteAlarm();}
        else await this.save();
        return;
      }
      if (r.game?.pendingCast && r.game.pendingCast.deadline <= now) {
        const pending = r.game.pendingCast, seat = r.game.duel!.active === 0 ? 1 : 0;
        let command: Command = { type: 'SILENCE_RESPONSE', windowId: pending.id, pass: true };
        if (r.bot && seat === 1) {
          const bank = r.game.duel!.other;
          const seal = bank.hand.find(card => card.cardId === 'dark_silence_seal' && !card.unavailableThisTurn);
          const discard = bank.hand.find(card => card.uid !== seal?.uid);
          const owner = r.game.units.find(unit => unit.id === bank.heroId);
          if (seal && discard && owner?.defId === 'mage' && bank.energy >= 2 && !owner.statuses.some(status => PVP_CONTENT.statuses[status.id]?.preventsActions)) command = { type: 'SILENCE_RESPONSE', windowId: pending.id, pass: false, sealUid: seal.uid, discardUid: discard.uid };
        }
        await this.applyRoomCommand(seat, { id: `response-timeout:${pending.id}`, version: r.version, command }, true);
        return;
      }
      if (
        r.bot &&
        r.bot.nextDecisionAt !== null &&
        r.bot.nextDecisionAt <= now &&
        (r.deadline === null || r.deadline > now) &&
        r.game &&
        !r.result &&
        r.game.duel?.active === 1 &&
        !r.game.pendingCast &&
        r.members[0]!.offlineAt === null
      ) {
        try {
          if(r.game.legendary){await this.legendaryTurn();return;}
          const turn = r.game.duel.turns;
          if (r.bot.turn !== turn) {
            r.bot.turn = turn;
            r.bot.actions = 0;
            r.bot.cpuMs = 0;
            r.bot.nodes = 0;
          }
          const fallback = () =>
            r.game!.player.pendingCardChoice ? { type: 'RESOLVE_CARD_CHOICE' as const, choiceUid: r.game!.player.pendingCardChoice.allowKeep ? null : r.game!.player.pendingCardChoice.options[0]!.uid } :
            fallbackDiscardUid(r.game!)
              ? {
                  type: "END_TURN" as const,
                  discardUid: fallbackDiscardUid(r.game!)!,
                }
              : { type: "END_TURN" as const };
          const limits = botTurnBudget(r.bot.identity.level);
          const exhausted =
            r.bot.actions >= limits.maxActions - 1 ||
            r.bot.cpuMs >= limits.wallMs ||
            (r.bot.nodes ?? 0) >= limits.nodes;
          const pendingEnd =
            r.bot.pendingEnd?.turn === turn ? r.bot.pendingEnd : null;
          const planned = pendingEnd
            ? { command: pendingEnd.command, cpuMs: 0, nodes: 0 }
            : exhausted
              ? { command: fallback(), cpuMs: 0, nodes: 0 }
              : planBot(
                  botObservation(r.game, 1, PVP_CONTENT),
                  PVP_CONTENT,
                  {
                    ...r.bot.identity,
                    seed:
                      (r.bot.identity.seed + turn * 257 + r.bot.actions) >>> 0,
                  },
                  {
                    maxCpuMs: Math.max(1, limits.wallMs - r.bot.cpuMs),
                    maxNodes: Math.max(0, limits.nodes - (r.bot.nodes ?? 0)),
                  },
                );
          const command = planned.command;
          if (!validCommand(command)) throw Error("BAD_BOT_COMMAND");
          if (command.type === "END_TURN" && !pendingEnd) {
            r.bot.cpuMs += planned.cpuMs;
            r.bot.nodes = (r.bot.nodes ?? 0) + planned.nodes;
            r.bot.pendingEnd = { turn, command };
            r.bot.nextDecisionAt = null;
            r.bot.nextDelayMs = botPause(
              "end",
              r.bot.identity.seed,
              turn,
              r.bot.actions,
            );
            await this.save();
            return;
          }
          delete r.bot.pendingEnd;
          const id = `bot:${turn}:${r.bot.actions}`;
          r.bot.actions++;
          r.bot.cpuMs += planned.cpuMs;
          r.bot.nodes = (r.bot.nodes ?? 0) + planned.nodes;
          r.bot.nextDecisionAt = null;
          r.bot.errors = 0;
          await this.applyRoomCommand(1, { id, version: r.version, command });
          return;
        } catch {
          this.room = (await this.ctx.storage.get<Room>("room")) ?? r;
          const current = this.room!;
          current.bot!.errors++;
          current.bot!.nextDecisionAt = now + 1000;
          if (current.bot!.errors >= 3) {
            await this.finish(-1, "BOT_SERVER_ERROR");
            this.broadcast();
          } else await this.save();
          return;
        }
      }
      const expired = r.members.findIndex(
        (m) => m.offlineAt !== null && m.offlineAt + 60000 <= now,
      );
      if (r.game && expired >= 0) {
        const connected = r.members.findIndex((m) => m.offlineAt === null);
        if (connected >= 0) {
          await this.finish(connected, "OPPONENT_DISCONNECTED");
          this.broadcast();
        } else if (r.members.every((m) => m.offlineAt! + 60000 <= now)) {
          await this.finish(-1, "BOTH_DISCONNECTED");
          this.broadcast();
        } else {
          r.deadline = now + 60000;
          await this.save();
        }
      } else if (r.expiresAt <= now) {
        if (r.game) {
          await this.finish(-1, "MATCH_EXPIRED");
          this.broadcast();
          return;
        }
        await this.expireLobbyRegistration(now);
        for (const s of this.ctx.getWebSockets()) s.close(1000, "Room expired");
      } else if (r.game && r.deadline !== null && r.deadline <= now) {
        if (r.members.every((m) => m.offlineAt === null)) {
          // Timer expired: the server ends the turn itself. Over the hand size it discards by the
          // deterministic fallback rule (last card in hand), recorded in the command log.
          const fallback = fallbackDiscardUid(r.game),
            command: Command = r.game.player.pendingCardChoice
              ? { type: 'RESOLVE_CARD_CHOICE', choiceUid: r.game.player.pendingCardChoice.allowKeep ? null : r.game.player.pendingCardChoice.options[0]!.uid }
              : fallback
              ? { type: "END_TURN", discardUid: fallback }
              : { type: "END_TURN" },
            seat = r.game.duel!.active,
            previousTurn=r.game.duel!.turns,
            result = applyDuel(r.game, command, PVP_CONTENT);
          r.game = result.state;
          r.version++;
          r.commandCount++;
          const writes = {
            ["command:" +
            r.matchId +
            ":" +
            String(r.commandCount).padStart(8, "0")]: {
              seat,
              command,
              version: r.version,
            },
          };
          r.deadline = r.game.deferredHandLimitRules===1 ? (r.game.duel!.turns===previousTurn?now:now+90000) : command.type === 'RESOLVE_CARD_CHOICE' ? now : now + 90000;
          if (r.game.outcome)
            await this.finish(
              r.game.duel?.winner ?? r.game.dominion?.winner ??
                (r.game.units.some((u) => u.id === r.game!.duel!.champions[0])
                  ? 0
                  : 1),
              r.game.outcome?.reason === "DECK_OUT" ? "DECK_OUT" : r.game.dominion?.winner != null
                ? "DOMINION_SCORE"
                : "CHAMPION_DEFEATED",
              writes,
            );
          else await this.save(writes);
          this.broadcast(result.events);
        } else r.deadline = now + 60000;
        await this.save();
      } else await this.save();
    });
  }
}
export function validCommand(c: unknown): c is Command {
  if (!c || typeof c !== "object") return false;
  const v = c as Record<string, unknown>;
  const pos = (p: unknown) =>
    !!p &&
    typeof p === "object" &&
    Number.isInteger((p as { x: number }).x) &&
    Number.isInteger((p as { y: number }).y) &&
    Math.abs((p as { x: number }).x) < 100 &&
    Math.abs((p as { y: number }).y) < 100;
  if (v.type === 'REDEMPTION_SUPPORT') return typeof v.unitId === 'string' && v.unitId.length > 0 && v.unitId.length < 100 && typeof v.targetId === 'string' && v.targetId.length > 0 && v.targetId.length < 100 && (v.action === 'HEAL' || v.action === 'PROTECT');
  if (v.type === 'SILENCE_RESPONSE') return typeof v.windowId === 'string' && v.windowId.length > 0 && v.windowId.length < 80 && (v.pass === true || (v.pass === false && typeof v.sealUid === 'string' && v.sealUid.length > 0 && v.sealUid.length < 100 && typeof v.discardUid === 'string' && v.discardUid.length > 0 && v.discardUid.length < 100));
  if (v.type === 'RESOLVE_CARD_CHOICE') return v.choiceUid === null || (typeof v.choiceUid === 'string' && v.choiceUid.length > 0 && v.choiceUid.length < 100);
  if(v.type === "LEGENDARY_STEP")return pos(v.to);
  if (v.type === "END_TURN")
    return (
      v.discardUid === undefined ||
      (typeof v.discardUid === "string" && v.discardUid.length < 100)
    );
  if (v.type === "SEARCH_SUMMON")
    return (
      typeof v.cardUid === "string" &&
      v.cardUid.length > 0 &&
      v.cardUid.length < 100 &&
      typeof v.choiceUid === "string" &&
      v.choiceUid.length > 0 &&
      v.choiceUid.length < 100
    );
  if (v.type === "PLAY_CARD")
    return (
      typeof v.cardUid === "string" &&
      v.cardUid.length < 100 &&
      (v.target === null || pos(v.target)) &&
      (v.secondary === undefined || pos(v.secondary)) &&
      (v.sacrificeHp===undefined||(typeof v.sacrificeHp==='number'&&Number.isSafeInteger(v.sacrificeHp)&&v.sacrificeHp>0&&v.sacrificeHp<100000)) &&
      (v.wallOrientation === undefined ||
        v.wallOrientation === "HORIZONTAL" ||
        v.wallOrientation === "VERTICAL")
    );
  if (v.type === "MOVE_UNIT")
    return typeof v.unitId === "string" && v.unitId.length < 100 && pos(v.to);
  if (v.type === "COMMIT_RITUAL_PIECE" || v.type === "RELEASE_RITUAL_PIECE")
    return typeof v.cardUid === "string" && v.cardUid.length < 100&&(v.ritualId===undefined||(v.type==="COMMIT_RITUAL_PIECE"&&v.ritualId==="resonance-network"));
  if (v.type === "ACTIVATE_RITUAL")
    return (
      typeof v.ritualId === "string" &&
      v.ritualId.length < 100 &&
      (v.target === null || pos(v.target))
    );
  return false;
}

function canonicalCommand(command: Command): Command {
  if (command.type === 'REDEMPTION_SUPPORT') return {type:command.type,unitId:command.unitId,targetId:command.targetId,action:command.action};
  if (command.type === 'SILENCE_RESPONSE') return command.pass ? { type: command.type, windowId: command.windowId, pass: true } : { type: command.type, windowId: command.windowId, pass: false, sealUid: command.sealUid, discardUid: command.discardUid };
  if (command.type === 'RESOLVE_CARD_CHOICE') return { type: command.type, choiceUid: command.choiceUid };
  if(command.type==='LEGENDARY_STEP')return {type:command.type,to:{x:command.to.x,y:command.to.y}};
  if (command.type === "SEARCH_SUMMON")
    return {
      type: command.type,
      cardUid: command.cardUid,
      choiceUid: command.choiceUid,
    };

  if (command.type === "END_TURN")
    return command.discardUid === undefined
      ? { type: "END_TURN" }
      : { type: "END_TURN", discardUid: command.discardUid };
  if (command.type === "MOVE_UNIT")
    return {
      type: "MOVE_UNIT",
      unitId: command.unitId,
      to: { x: command.to.x, y: command.to.y },
    };
  if (
    command.type === "COMMIT_RITUAL_PIECE" ||
    command.type === "RELEASE_RITUAL_PIECE"
  )
    return { type: command.type, cardUid: command.cardUid };
  // Never reached in PvP (validCommand refuses INTERACT); keeps the Command union exhaustive.
  if (command.type === "INTERACT")
    return { type: "INTERACT", mechanismId: command.mechanismId };
  if (command.type === "ACTIVATE_RITUAL")
    return {
      type: "ACTIVATE_RITUAL",
      ritualId: command.ritualId,
      target: command.target
        ? { x: command.target.x, y: command.target.y }
        : null,
    };
  return {
    type: "PLAY_CARD",
    cardUid: command.cardUid,
    target: command.target
      ? { x: command.target.x, y: command.target.y }
      : null,
    ...(command.sacrificeHp!==undefined?{sacrificeHp:command.sacrificeHp}:{}),
    // Only present when sent: older logs replay byte for byte.
    ...(command.secondary
      ? { secondary: { x: command.secondary.x, y: command.secondary.y } }
      : {}),
    ...(command.wallOrientation
      ? { wallOrientation: command.wallOrientation }
      : {}),
  };
}

/** Compatible rule catalog for active rooms; championAllowed still gates every new loadout. */
export const PVP_CONTENT = withDarkLightRelease(withShapeshifterRelease(withArcher(DEFAULT_CONTENT)));
