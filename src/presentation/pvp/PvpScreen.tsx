import {LEGENDARY_PROTOCOL,legendaryContent} from '../../game/legendary/definitions';
import {INFORMED_RESPONSE_PROTOCOL} from '../../protocol/negationResponse';
import {RankedChallenge} from '../ranked/GlobalRanked';
import {rankedOccupied,useRankedPresence} from '../ranked/rankedPresence';
import {READINESS_PROTOCOL,type BattlePreparation}from'../../protocol/battleReadiness';
import {useScenePreparation}from'../loading/scenePreparation';
import {battleAudioSession}from'../audio/BattleAudioScene';
import {audioExperimentEnabled}from'../audio/audio';
import {BattleFrame} from '../battle/BattleFrame';
import {BattleRail} from '../battle/BattleRails';
import {OpponentChampion} from '../battle/OpponentChampion';
import {TacticalOverview} from '../react/components/TacticalOverview';
import {BattlePileBank} from "../battle/BattlePileZones";
import {roomConnectionRelease} from '../../game/pvp/content-release';
import { navigatePlay } from "../play/navigation";
import { PvpVersus } from "./PvpVersus";import {
  BOT_POLICY_VERSION,
} from "../../game/ai/ranked-bot-policy";
import { PvpTerrainInfo } from "./PvpTerrainInfo";
import { PvpTurnSummary } from "./PvpTurnSummary";
import { drawRitual, classifyDraws } from "../cards/drawRitual";
import { contentReleaseUrl } from "../cloud/contentRelease";
import { AnimatedReward } from "../results/ResultProgress";
import { BattleResultPresentation } from "../results/BattleResultPresentation";
import "../react/components/BattleStyles";
import { useMechanismPlayback } from "../mechanisms/mechanismPlayback";
import { useMasteryBattleFeedback } from "../mastery/MasteryFeedback";
import { PRESENTATION_CONTENT as DEFAULT_CONTENT } from "../qa/shapeshifter/runtime";
import { PauseMenu } from "../react/components/PauseMenu";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  GameEngine,
  deckSummaries,
  COMPETITIVE_DECK_RULES as DECK_RULES,
  type GameState,
  type GameEvent,
  type Command,
} from "../../game";
import { type PvpMode } from "../../game/pvp/dominion";
import { PVP_MAPS, mapSpawns } from "../../game/pvp/maps";
import { CLOUD_CONFIG } from "../cloud/config";
import { loadSession } from "../cloud/session";
import { useBattleStore } from "../store/battleStore";
import { presentationBus } from "../events/presentationBus";
import { BoardView } from "../react/components/BoardView";
import { BattleScenery } from "../react/components/BattleScenery";
import { encounterIdentity, presentationSceneId } from "../assets/visualIdentity";
import { HeroPanel, HandBar, CombatLog } from "../react/components/Hud";
import { describeEvent, rememberUnits, ERROR_LABEL } from "../react/format";
import "../../styles/pvp.css";
import { PvpLobby, lobbyDeckId } from "./PvpLobby";
import type { CustomPick } from "../maps/LobbyMapPicker";
import { roomPvpMap, roomScenario, type RoomCustomMap } from "../../game/maps/custom-map";
import { PvpHistory } from "./PvpHistory";
import { MatchChat, useMatchFriend } from "../social/MatchChat";
import { setPvpReportContext } from "../support/reportContext";
import {
  PvpBanter,
  PvpVictoryLines,
  pvpMatchKey,
} from "../dialogue/DialogueGates";
import { useRankedQueue } from "../ranked/useRankedQueue";
import {
  RankedPanel,
  RankedResult,
  type QueueKind,
} from "../ranked/RankedViews";
import type { RankedSnapshot } from "../ranked/rankedApi";
import { pvpChampionRestriction } from "./eligibility";
import { VictoryBadge } from "../ranked/RankedCosmetics";
interface Snapshot {
  preparation?:Pick<BattlePreparation,'id'|'phase'|'deadline'|'activeAt'>&{ready:boolean};
  mode: PvpMode;
  mapId: string;
  /** Arcane Map Builder: the room's frozen custom revision (absent/null = official arena). */
  customMap?: RoomCustomMap | null;
  code: string;
  /** Absent on servers older than the dialogue pass. */
  matchId?: string;
  version: number;
  seat: number;
  bot?: {
    identity: import("../../game/ai/ranked-bot-policy").BotIdentity;
    outcome: {
      outcome: string;
      rpDelta: number;
      rpBefore?: number;
      rpAfter?: number;
      xp: number;
      restrictions: string[];
    } | null;
  };
  members: {
    name: string;
    heroId: string;
    deckId?: string;
    avatarId?: string | null;
    frameId?: string | null;
    titleId?: string | null;
    crestId?: string | null;
    badgeId?: string | null;
    ready: boolean;
    connected: boolean;
  }[];
  game: GameState | null;
  events: GameEvent[];
  deadline: number | null;
  expiresAt: number;
  result: { winner: number; reason: string } | null;
  /** Ranked Preseason room; null/absent = casual. */
  ranked?: RankedSnapshot | null;
}
const REASONS: Record<string, string> = {
  DECK_OUT: "Derrota por agotamiento del mazo",
  DOMINION_SCORE: "Victoria por Dominio Arcano",
  CHAMPION_DEFEATED: "Campeón derrotado",
  SURRENDER: "Rendición",
  OPPONENT_DISCONNECTED: "El rival no volvió a conectarse",
  ABANDONED: "Abandono de la partida",
  BOTH_DISCONNECTED: "Ambos jugadores perdieron la conexión",
  MATCH_EXPIRED: "La partida venció",
};
const ERRORS: Record<string, string> = {
  ...ERROR_LABEL,
  RESPONSE_EXPIRED: 'La ventana de respuesta terminó.',
  NOT_YOUR_TURN: "Es el turno del rival.",
  STALE_VERSION: "La partida cambió. Confirma de nuevo tu acción.",
  OPPONENT_DISCONNECTED: "Esperando la reconexión del rival.",
  TURN_EXPIRED: "Tu turno terminó.",
  BATTLE_OVER: "La partida ya terminó.",
  BAD_COMMAND: "La acción no es válida.",
};
const LAST_ROOM = "rpg-go-tactics:pvp-room";
/** Liveness probe while a room is unresolved: a ping every PROBE_MS, a socket without pong after PONG_MS is stale. */
const PROBE_MS = 10000,
  PONG_MS = 5000;
async function api(path: string, body?: unknown) {
  const session = loadSession();
  if (!session) throw Error("Inicia sesión para jugar PvP.");
  if(path==='ready'){
    const capability=await fetch(CLOUD_CONFIG.apiUrl+'/api/tactics/availability',{cache:'no-store'});const state=await capability.json();
    if(!capability.ok||state.readinessProtocol!==READINESS_PROTOCOL)throw Error('Actualización en curso. Recarga el juego antes de iniciar otro combate.');
  }
  const res = await fetch(
    contentReleaseUrl(CLOUD_CONFIG.apiUrl + "/api/tactics/pvp/" + path + (path.includes("?")?"&":"?")+"readinessProtocol="+READINESS_PROTOCOL),
    {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + session.token,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    },
  );
  const data = await res.json();
  if (res.status === 401) {
    if (loadSession()?.token === session.token)
      useBattleStore.getState().sessionExpired();
    throw Error("Tu sesión venció. Inicia sesión de nuevo para reconectar.");
  }
  if (!res.ok)
    throw Object.assign(new Error(data.error?.message ?? "No se pudo conectar."), {
      status: res.status,
    });
  return data;
}
export function PvpScreen({
  onExit,
  onOpponentHistory,
  mobile = false,
  active = true,
}: {
  active?: boolean;
  mobile?: boolean;
  onExit: () => void;
  onOpponentHistory?: (username: string) => void;
}) {
  const [versus, setVersus] = useState(false);
  const [entryPending, setEntryPending] = useState(false);
  const versusWaiter = useRef<((proceed: boolean) => void) | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null),
    [code, setCode] = useState(""),
    [mode, setMode] = useState<PvpMode>("DUEL"),
    [mapId, setMapId] = useState("classic"),
    [customPick, setCustomPick] = useState<CustomPick | null>(null),
    [error, setError] = useState(""),
    [network, setNetwork] = useState("Conectando…"),
    [busy, setBusy] = useState(false),
    [history, setHistory] = useState(false),
    [queueKind, setQueueKind] = useState<QueueKind>(() =>
      new URLSearchParams(location.search).get("queue") === "ranked"
        ? "RANKED"
        : "CASUAL",
    ),
    [clock, setClock] = useState(Date.now());
  const profile = useBattleStore((s) => s.profile);
  const selectedHero = profile.selectedChampionId;
  const socket = useRef<WebSocket | null>(null),
    latest = useRef<Snapshot | null>(null),
    retry = useRef<ReturnType<typeof setTimeout> | null>(null),
    alive = useRef(true),
    pending = useRef<{ id: string; version: number; command: Command } | null>(
      null,
    ),
    lastRevision = useRef(-1),
    connectionGeneration = useRef(0),
    pingSentAt = useRef<number | null>(null);
  useEffect(() => {
    const update = () => {
      if (!latest.current)
        setQueueKind(
          new URLSearchParams(location.search).get("queue") === "ranked"
            ? "RANKED"
            : "CASUAL",
        );
    };
    window.addEventListener("rpggo-play-route", update);
    return () => window.removeEventListener("rpggo-play-route", update);
  }, []);
  const boardPrepared=useScenePreparation(s=>s.boardReady),initialDialogues=useScenePreparation(s=>s.dialogues);
  const initialDraw=useSyncExternalStore(drawRitual.subscribe,drawRitual.getSnapshot);
  const readinessSent=useRef(0);
  useEffect(()=>{
    const prep=snapshot?.preparation,ws=socket.current;
    if(!prep||prep.phase!=='PREPARING'||prep.ready||!boardPrepared||initialDialogues||initialDraw.phase!=='idle'||network!=='Conectado'||!ws||ws.readyState!==WebSocket.OPEN||document.hidden)return;
    const frame=requestAnimationFrame(()=>{
      const live=latest.current;if(live?.preparation?.phase!=='PREPARING'||live.matchId!==prep.id||document.hidden)return;
      const hand=Array.from(document.querySelectorAll<HTMLElement>('.pvp-match-layout .hand .card'));
      if(hand.length!==(live.game?.player.hand.length??0)||hand.some(c=>c.dataset.drawHidden==='true'||c.getBoundingClientRect().width===0)||!document.querySelector('.pvp-match-layout .hero-vitals'))return;
      if(Date.now()-readinessSent.current<900)return;
      readinessSent.current=Date.now();ws.send(JSON.stringify({type:'battle-ready',protocol:READINESS_PROTOCOL,matchId:prep.id}));
    });
    return()=>cancelAnimationFrame(frame);
  },[snapshot,boardPrepared,initialDialogues,initialDraw.phase,network,clock]);
  // Ranked queue: a MATCHED ticket opens its server-created room like a joined code.
  const ranked = useRankedQueue((room) => {
    alive.current=true;
    setQueueKind("RANKED");
    socket.current?.close();
    lastRevision.current = -1;
    setCode(room);
    void connect(room);
  });
  const hero =
    snapshot?.members[snapshot.seat]?.heroId ??
    (ranked.queue.state === "SEARCHING" ? ranked.queue.heroId : selectedHero);
  const masteryFeedback = useMasteryBattleFeedback({
    heroId: hero,
    heroName: DEFAULT_CONTENT.heroes[hero]?.name ?? "Campeón",
    battleKey: snapshot ? pvpMatchKey(snapshot) : null,
    finished: !!snapshot?.result,
  });
  const decks = deckSummaries(profile, hero, DEFAULT_CONTENT, DECK_RULES);
  const queueLocked = ranked.busy || ranked.queue.state !== "IDLE";
  const roomDeck = snapshot?.members[snapshot.seat]?.deckId;
  const queueDeck =
    ranked.queue.state === "SEARCHING" && ranked.queue.heroId === hero
      ? ranked.queue.deckId
      : undefined;
  const deckId = lobbyDeckId(decks, roomDeck, queueDeck);
  const deckValid = !!decks.find((d) => d.deckId === deckId)?.valid;
  const loadoutLocked =
    busy ||
    versus ||
    queueLocked ||
    !!snapshot?.ranked ||
    !!snapshot?.members[snapshot.seat]?.ready;
  const rankedFinished = !!snapshot?.ranked && !!snapshot.result;
  useEffect(() => {
    if (rankedFinished) void ranked.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rankedFinished]);
  function renderSnapshot(next: Snapshot, liveDraw = false) {
    const previousGame = latest.current?.game;
    const previousPreparation=latest.current?.preparation;
    if (next.result) drawRitual.complete();
    if (next.version < lastRevision.current) return;
    const fresh = next.version > lastRevision.current;
    lastRevision.current = next.version;
    latest.current = next;
    setSnapshot(next);
    setCode(next.code);
    setPvpReportContext({
      roomCode: next.code,
      mode: next.mode,
      heroId: next.members[next.seat]?.heroId ?? null,
      inMatch: next.game !== null,
    });
    if (fresh) pending.current = null;
    setBusy(false);
    if(next.ranked&&next.members[next.seat]?.ready&&!active)navigatePlay('pvp',{queue:'ranked'});
    if (next.ranked) useRankedPresence.setState({heroId:next.members[next.seat]?.heroId??null,deckId:next.members[next.seat]?.deckId??null});
    if (next.game) {
      if(!active)navigatePlay("pvp",{queue:next.ranked?"ranked":undefined});
      if (!liveDraw) drawRitual.complete();

      if (next.game.outcome) drawRitual.complete();
      const state = next.game,
        old = useBattleStore.getState().state;
      rememberUnits(old ?? state);
      const engine = GameEngine.fromSnapshot(
        state,
        state.legendary ? legendaryContent(DEFAULT_CONTENT) : DEFAULT_CONTENT,
        roomScenario(roomPvpMap(next.mapId ?? "classic", next.mode, next.customMap), next.mode),
      );
      engine.wallOrientation = useBattleStore.getState().wallOrientation;
      useBattleStore.setState({
        engine,
        state,
        mode: null,
        selectedCardUid: null,
        pairSelection: null,
        aim: null,
        introLocked: false,
        readinessLocked:!!next.preparation&&next.preparation.phase!=='ACTIVE',
        introReached: ["unlock"],
        notice: null,
        onlineCommand: send,
        log: next.events
          .filter(
            (e) =>
              e.type === "LEGENDARY_ABILITY" ||
              e.type === "CARD_PLAYED" ||
              e.type === "UNIT_DAMAGED" ||
              e.type === "SUMMON_ATTACKED",
          )
          .map((e, i) => ({
            id: next.version * 100 + i,
            text: describeEvent(e, state)?.text ?? e.type,
            tone: "info",
          })),
      });

      if(fresh&&liveDraw&&previousPreparation?.phase==='PREPARING'&&next.preparation?.phase==='ACTIVE'){useBattleStore.getState().showTurnBanner(state.activeFaction,state.round);if(audioExperimentEnabled)battleAudioSession.opening(`pvp:${pvpMatchKey(next)}`,state);}
      if (fresh && next.events.length)
        presentationBus.publish(next.events, state, {key:`pvp:${next.matchId??next.code}:${next.version}`,live:liveDraw,before:previousGame??undefined});
      if (fresh)
        drawRitual.enqueue(
          classifyDraws({
            events: next.events,
            state: next.game,
            previous: previousGame,
            content: DEFAULT_CONTENT,
            online: true,
            live: liveDraw,
            revision: `${next.code}:${next.version}`,
          }),
        );
    }
  }
  function send(command: Command) {
    drawRitual.complete();
    const s = latest.current;
    if (
      !s?.game ||
      (s.game.phase !== 'PLAYER' && !(command.type === 'SILENCE_RESPONSE' && s.game.responseWindow?.respondingHeroId === s.game.player.heroId)) ||
      (!!s.game.responseWindow && command.type !== 'SILENCE_RESPONSE') ||
      pending.current ||
      socket.current?.readyState !== WebSocket.OPEN ||
      s.members.some((m) => !m.connected)
    )
      return;
    const action = { id: crypto.randomUUID(), version: s.version, command };
    pending.current = action;
    setBusy(true);
    socket.current.send(JSON.stringify(action));
  }
  async function connect(room: string) {
    const generation = ++connectionGeneration.current;
    if (retry.current) clearTimeout(retry.current);
    const oldSocket = socket.current;
    socket.current = null;
    oldSocket?.close();
    setNetwork("Conectando…");
    try {
      const token = await api("connect", { code: room });
      if (!alive.current || generation !== connectionGeneration.current) return;
      const url = new URL(CLOUD_CONFIG.apiUrl + "/api/tactics/pvp/socket");
      url.searchParams.set("clientRelease", roomConnectionRelease(token.clientRelease));
      url.searchParams.set("responseProtocol",INFORMED_RESPONSE_PROTOCOL);
      url.searchParams.set("botProtocol", BOT_POLICY_VERSION);
      url.searchParams.set("legendaryProtocol",LEGENDARY_PROTOCOL);
      url.searchParams.set("readinessProtocol",READINESS_PROTOCOL);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("code", room);
      url.searchParams.set("ticket", token.ticket);
      const ws = new WebSocket(url);
      socket.current = ws;
      pingSentAt.current = null;
      ws.onopen = () => {
        setNetwork("Conectado");
        localStorage.setItem(LAST_ROOM, room);
        if (pending.current) ws.send(JSON.stringify(pending.current));
      };
      let initialSnapshot = true;
      ws.onmessage = (e) => {
        if (socket.current !== ws) return;
        const msg = JSON.parse(e.data);
        if (msg.type === "snapshot") {
          renderSnapshot(msg, !initialSnapshot);
          initialSnapshot = false;
        } else if (msg.type === "pong") {
          pingSentAt.current = null;
          // The server moved on without this client seeing it (a push was lost): pull the truth.
          if (msg.version > lastRevision.current) {
            initialSnapshot = true;
            ws.send(JSON.stringify({ type: "resync" }));
          }
        } else if (msg.type === "ack") {
          pending.current = null;
          setBusy(false);
        } else if (msg.type === "error") {
          setError(ERRORS[msg.message] ?? "No se pudo aplicar la acción.");
          pending.current = null;
          setBusy(false);
          initialSnapshot = true;
          ws.send(JSON.stringify({ type: "resync" }));
        }
      };
      ws.onclose = () => {
        if (!alive.current || socket.current !== ws) return;
        setNetwork("Reconectando…");
        setBusy(false);
        retry.current = setTimeout(() => void connect(room), 1500);
      };
      ws.onerror = () => ws.close();
    } catch (e) {
      if (generation !== connectionGeneration.current) return;
      setNetwork(
        `Sin conexión · ${e instanceof Error ? e.message : "Error de conexión"}`,
      );
      if (alive.current && latest.current) {
        void readState(room);
        retry.current = setTimeout(() => void connect(room), 3000);
      }
    }
  }
  /** Authoritative HTTP read of the room (same view as a socket snapshot); never infers a result. */
  async function readState(room: string) {
    try {
      const data = await api("state?code=" + encodeURIComponent(room));
      if (alive.current && latest.current?.code === data.code)
        renderSnapshot(data);
      return data as Snapshot;
    } catch (e) {
      const status=(e as {status?:number}).status;
      if((status===404||status===410)&&latest.current?.code===room&&!latest.current.game){
        if(localStorage.getItem(LAST_ROOM)===room)localStorage.removeItem(LAST_ROOM);
        connectionGeneration.current++;if(retry.current)clearTimeout(retry.current);retry.current=null;
        const old=socket.current;socket.current=null;old?.close();latest.current=null;setSnapshot(null);ranked.reset();void ranked.refresh();
      }
      return null;
    }
  }
  /** A socket that stopped answering (or a push this client missed): pull the truth, then reconnect. */
  async function recover(room: string) {
    const generation = connectionGeneration.current;
    await readState(room);
    if (alive.current && generation === connectionGeneration.current)
      void connect(room);
  }
  const unresolved =
    !!snapshot &&
    (!snapshot.result ||
      (!!snapshot.ranked &&
        !snapshot.ranked.outcome &&
        !snapshot.bot?.outcome));
  useEffect(()=>{
    if(ranked.queue.state==='IDLE'&&ranked.profile?.enabled&&!ranked.busy&&snapshot?.ranked&&!snapshot.game&&!snapshot.result)void readState(snapshot.code);
    // A cross-tab cancellation is confirmed against the existing authoritative room.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[ranked.queue.state,ranked.profile?.enabled,ranked.busy,snapshot?.code]);
  // Liveness while the room is unresolved: the terminal state (abandon, timeout, result) is pushed
  // once by the server; a half-open socket or a frozen tab must not keep a stale live view.
  useEffect(() => {
    if (!unresolved) return;
    let lastPing = 0;
    const probe = (force = false) => {
      const ws = socket.current,
        room = latest.current?.code,
        now = Date.now();
      if (!room || !ws || ws.readyState !== WebSocket.OPEN) return;
      if (pingSentAt.current !== null) {
        if (now - pingSentAt.current >= PONG_MS) void recover(room);
        return;
      }
      if (!force && now - lastPing < PROBE_MS) return;
      lastPing = pingSentAt.current = now;
      ws.send(JSON.stringify({ type: "ping" }));
    };
    const visible = () => {
      if (document.visibilityState === "visible") probe(true);
    };
    const timer = setInterval(probe, 1000);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", visible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", visible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unresolved]);
  // The connection lifecycle intentionally captures stable refs on mount.
  useEffect(() => {
    alive.current = true;
    const clockTimer = setInterval(() => setClock(Date.now()), 1000);
    void api("active")
      .then(({ code: active }) => {
        const saved = active ?? localStorage.getItem(LAST_ROOM);
        if (saved) void connect(saved);
        else setNetwork("Sin sala");
      })
      .catch((e) => {
        setError(e.message);
        setNetwork("Sin conexión");
      });
    return () => {
      alive.current = false;
      versusWaiter.current?.(false);
      versusWaiter.current = null;
      drawRitual.reset();
      clearInterval(clockTimer);
      setPvpReportContext(null);
      if (retry.current) clearTimeout(retry.current);
      socket.current?.close();
      useBattleStore.setState({
        onlineCommand: null,
        engine: null,
        state: null,
        playbackBusy: false,
        introLocked: false,
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // connection lifecycle is owned by this screen
  function finishVersus(proceed: boolean) {
    const finish = versusWaiter.current;
    versusWaiter.current = null;
    setVersus(false);
    finish?.(proceed);
  }
  const roomAction=useRef(false),leaving=useRef(false);
  async function action(path:string){
    if(roomAction.current||leaving.current)return;
    roomAction.current=true;
    try{
      const perform=async()=>{
        if(path==='ready'&&snapshot?.ranked){
          const current:Snapshot=await api('state?code='+encodeURIComponent(snapshot.code));
          renderSnapshot(current);
          if(current.game||current.result||current.members[current.seat]?.ready||current.expiresAt<=Date.now())return;
        }
        await performAction(path);
      };
      if(path==='ready'&&snapshot?.ranked&&typeof navigator!=='undefined'&&navigator.locks)
        await navigator.locks.request('rpggo-ranked-ready:'+snapshot.code,perform);
      else await perform();
    }catch(e){setError(e instanceof Error?e.message:'No se pudo confirmar el desafío.');}
    finally{roomAction.current=false;}
  }
  async function performAction(path: string) {
    if (versusWaiter.current || busy) return;
    if (["create","join","rematch"].includes(path)&&rankedOccupied()){setError("Cancela la búsqueda Ranked antes de abrir otro combate.");return;}

    if (
      ["create", "join", "ready", "rematch"].includes(path) &&
      (!deckId || (!snapshot?.ranked && !deckValid))
    ) {
      setError("Corrige el mazo seleccionado antes de entrar a la arena.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      if (
        path === "ready" &&
        snapshot &&
        !snapshot.game &&
        snapshot.members.length === 2 &&
        !snapshot.members[snapshot.seat]?.ready
      ) {
        const epoch = connectionGeneration.current;
        setVersus(true);
        const proceed = await new Promise<boolean>((resolve) => {
          versusWaiter.current = resolve;
        });
        if (
          !proceed ||
          !alive.current ||
          connectionGeneration.current !== epoch
        )
          return;
        setEntryPending(true);
      }
      const data = await api(path, {
        code,
        heroId: hero,
        deckId,
        ...(path === "create"
          ? customPick && mode === "DUEL"
            ? { mode: "DUEL", customMap: customPick.selector }
            : { mode, mapId }
          : {}),
        // «Listo» names the exact arena (custom revision included) this player accepts.
        ...(path === "ready" && snapshot ? { mapRef: snapshot.mapId ?? "classic" } : {}),
      });
      if (path === "create" || path === "join") {
        socket.current?.close();
        lastRevision.current = -1;
        renderSnapshot(data);
        await connect(data.code);
      } else renderSnapshot(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error");
      if(path==='ready')setEntryPending(false);
    } finally {
      setBusy(false);
    }
  }
  async function exit() {
    if(leaving.current||roomAction.current)return;
    leaving.current=true;setBusy(true);
    try {
    if(!snapshot&&ranked.queue.state!=="IDLE"){onExit();return;}
    if (snapshot && !snapshot.result) {
      try {
        await api("leave", { code: snapshot.code });
      } catch (e) {
        // A confirmed missing/expired room has nothing left to abandon. Network,
        // permission and server failures must still retain the authoritative room.
        const status = (e as { status?: number } | null)?.status;
        if (status !== 404 && status !== 410) {
          setError((e as Error).message);
          return;
        }
      }
    }
    localStorage.removeItem(LAST_ROOM);
    setSnapshot(null);setCode("");setEntryPending(false);ranked.reset();void ranked.refresh();
    connectionGeneration.current++;
    if (retry.current) clearTimeout(retry.current);
    retry.current = null;
    pending.current = null;
    latest.current = null;
    const oldSocket = socket.current;
    socket.current = null;
    drawRitual.reset();
    oldSocket?.close();
    onExit();
    } finally {leaving.current=false;setBusy(false);}
  }
  /** Ranked result → back to the ranked panel (the room is finished; nothing to leave). */
  function backToRanked() {
    setEntryPending(false);
    setCode("");
    setHistory(false);
    setQueueKind(snapshot?.ranked || snapshot?.bot ? "RANKED" : "CASUAL");
    drawRitual.reset();
    pending.current = null;
    setError("");
    localStorage.removeItem(LAST_ROOM);
    connectionGeneration.current++;
    if (retry.current) clearTimeout(retry.current);
    retry.current = null;
    const old = socket.current;
    socket.current = null;
    old?.close();
    lastRevision.current = -1;
    latest.current = null;
    setSnapshot(null);
    setNetwork("Sin sala");
    useBattleStore.setState({
      onlineCommand: null,
      engine: null,
      state: null,
      playbackBusy: false,
    });
    ranked.reset();
    navigatePlay("pvp", {
      queue: snapshot?.ranked || snapshot?.bot ? "ranked" : undefined,
    });
    void ranked.refresh();
  }
  const challengePending=!!snapshot?.ranked&&!snapshot.game&&!snapshot.result&&!snapshot.members[snapshot.seat]?.ready&&!versus&&!entryPending&&snapshot.expiresAt>clock;
  const expiryChecked=useRef<string|null>(null);
  useEffect(()=>{
    if(!snapshot?.ranked||snapshot.game||snapshot.result||snapshot.expiresAt>clock||expiryChecked.current===snapshot.code)return;
    expiryChecked.current=snapshot.code;
    void api('state?code='+encodeURIComponent(snapshot.code)).then(data=>renderSnapshot(data)).catch(e=>{
      if(latest.current?.code!==snapshot.code)return;
      if(e.status!==404&&e.status!==410){expiryChecked.current=null;return;}
      if(retry.current)clearTimeout(retry.current);retry.current=null;
      localStorage.removeItem(LAST_ROOM);connectionGeneration.current++;socket.current?.close();socket.current=null;latest.current=null;setSnapshot(null);ranked.reset();void ranked.refresh();
    });
    // The server confirms expiration; no synthetic leave or competitive cancellation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[snapshot,clock]);
  const game = snapshot?.game, engine = useBattleStore((s) => s.engine);
  const playback = useBattleStore((s) => s.playbackBusy || s.introLocked);
  const presented = useMechanismPlayback((s) => s.state);
  const displayGame =
    playback && presented?.scenarioId === game?.scenarioId ? presented : game;
  // Official arenas keep the duel scenery; a custom map is dressed with its frozen ambience.
  const sceneTheme = game?.mapAmbience ? encounterIdentity(presentationSceneId(game)).theme : "duel";
  // Friend chat beside the match: same 1:1 conversation, separate socket, never battle state.
  const matchFriend = useMatchFriend(game ? snapshot.code : null);
  const seatHeroes = [
    snapshot?.members[0]?.heroId ?? "",
    snapshot?.members[1]?.heroId ?? "",
  ] as const;
  if(snapshot?.preparation?.phase==='ABORTED')return <section className="pvp-overlay" role="alert"><h2>No se pudo preparar el combate</h2><p>La preparación se canceló. No se registró resultado ni penalización de RP.</p><button type="button" onClick={()=>void exit()}>Volver</button></section>;
  if (game && engine)
    return (
      <div
        className={`pvp-match-layout ${matchFriend ? "has-friend-chat" : ""}`}
      >
        <BattleFrame
          data-preparation={snapshot.preparation?.phase??"ACTIVE"}
          className="pvp-battle"
          data-pvp-mode={snapshot.mode}
          data-pvp-map={snapshot.mapId ?? "classic"}
          data-map-ambience={game.mapAmbience ?? undefined}
          data-theme={sceneTheme}
          data-intro="done"
          data-reveal="unlock deal"
          data-action={busy ? "resolving" : "normal"}
        >
          <BattleScenery theme={sceneTheme} />
          <BattleRail slot="terrain"><PvpTerrainInfo name={roomPvpMap(snapshot.mapId ?? "classic", snapshot.mode, snapshot.customMap).name} state={game} content={engine.content}/></BattleRail>
          <BattleRail slot="map"><TacticalOverview state={displayGame??game}/></BattleRail>
          <header className="top-bar">
            <BattleRail slot="hero"><HeroPanel state={displayGame ?? game} engine={engine} finished={!!snapshot.result} /></BattleRail>
            <BattleRail slot="header"><div className="panel pvp-turn">
              {game.dominion && (
                <div
                  className="dominion-score"
                  aria-label="Puntuación de Dominio"
                >
                  <b>
                    DOMINIO · {game.dominion.scores[snapshot.seat]} —{" "}
                    {game.dominion.scores[1 - snapshot.seat]}
                  </b>
                  <small>
                    Objetivo: {game.dominion.target} ·{" "}
                    {game.dominion.suddenDeath
                      ? "Muerte súbita"
                      : game.round === 1
                        ? "Sin puntos en ronda 1"
                        : "Puntos al cerrar ronda"}
                  </small>
                  <div className="dominion-nodes">
                    {game.dominion.nodes.map((n, i) => (
                      <span
                        key={n.id}
                        data-control={
                          n.control === snapshot.seat
                            ? "own"
                            : typeof n.control === "number"
                              ? "rival"
                              : n.control
                        }
                        title={`Nodo ${i + 1}: ${n.control === snapshot.seat ? "Tú" : typeof n.control === "number" ? "Rival" : n.control === "CONTESTED" ? "Disputado" : "Neutral"}`}
                      >
                        ◈ {i + 1}{" "}
                        {n.control === snapshot.seat
                          ? "Tú"
                          : typeof n.control === "number"
                            ? "Rival"
                            : n.control === "CONTESTED"
                              ? "×"
                              : "○"}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <PvpTurnSummary
                ranked={!!snapshot.ranked}
                title={
                  busy || playback
                    ? "Resolviendo…"
                    : game.phase === "PLAYER"
                      ? "Tu turno"
                      : "Turno rival"
                }
                round={displayGame?.round ?? game.round}
                network={network}
                seconds={
                  snapshot.deadline
                    ? Math.max(0, Math.ceil((snapshot.deadline - clock) / 1000))
                    : null
                }
                validating={busy}
              />
            </div></BattleRail>
            <BattleRail slot="enemy"><OpponentChampion state={displayGame??game} content={engine.content}/></BattleRail>
          </header>
          {snapshot.preparation?.phase==='PREPARING'&&<div className="battle-preparation-status" role="status">Preparando el campo de batalla… El turno aún no ha comenzado.</div>}
          <main className="battle-main">
            <div className="board-column">
              <BattleRail slot="piles"><BattlePileBank state={game} content={engine.content} opponent/></BattleRail>
              <BoardView
                pvpEntry={entryPending}
                finished={!!snapshot.result && !playback}
                focusedEnemyId={null}
                cameraOrigin={
                  mapSpawns(
                    roomPvpMap(snapshot.mapId ?? "classic", snapshot.mode, snapshot.customMap),
                    snapshot.mode,
                  )[snapshot.seat]
                }
              />
            <BattleRail slot="piles"><BattlePileBank state={game} content={engine.content}/></BattleRail>
            </div>
          </main>
          <BattleRail slot="log"><CombatLog/></BattleRail>
          <BattleRail slot="pause"><PauseMenu online onExit={() => void exit()} onSurrender={!snapshot.result&&network==='Conectado'?()=>socket.current?.send(JSON.stringify({type:'surrender'})):undefined} ranked={!!snapshot.ranked}/></BattleRail>
          <PvpBanter
            content={DEFAULT_CONTENT}
            matchKey={pvpMatchKey(snapshot)}
            heroes={seatHeroes}
            viewerSeat={snapshot.seat}
            progress={{
              round: game.round,
              cardsPlayed: game.stats.cardsPlayed,
              finished: !!snapshot.result,
            }}
          />
          <HandBar
            key={`hand:${pvpMatchKey(snapshot)}`}
            audioBattleId={`pvp:${pvpMatchKey(snapshot)}`}
            battleReady={!snapshot.preparation||snapshot.preparation.phase==='ACTIVE'}
            state={game}
            engine={engine}
          />
          {snapshot.events
            .filter((e) => e.type === "DOMINION_SCORED")
            .map(
              (e) =>
                e.type === "DOMINION_SCORED" && (
                  <div
                    className="dominion-feedback"
                    role="status"
                    key={e.round}
                  >
                    Ronda {e.round} · +{e.points[snapshot.seat]} Dominio · Rival
                    +{e.points[1 - snapshot.seat]}
                  </div>
                ),
            )}
          {snapshot.events
            .filter((e) => e.type === "CARD_PLAYED")
            .map(
              (e) =>
                e.type === "CARD_PLAYED" && (
                  <div className="pvp-played" key={e.cardUid} role="status">
                    {DEFAULT_CONTENT.cards[e.cardId]?.name}
                  </div>
                ),
            )}
          {(network !== "Conectado" ||
            snapshot.members.some((m) => !m.connected)) &&
            !snapshot.result && (
              <div className="pvp-overlay" role="status">
                <h2>Esperando reconexión</h2>
                <p>La partida se conserva durante 60 segundos.</p>
                <button onClick={() => void connect(code)}>Reconectar</button>
              </div>
            )}
          {snapshot.result && !playback && (
            <BattleResultPresentation
              allowSkip
              key={`result:${pvpMatchKey(snapshot)}`}
              identity={pvpMatchKey(snapshot)}
              tone={
                snapshot.result.winner < 0
                  ? "ended"
                  : snapshot.result.winner === snapshot.seat
                    ? "victory"
                    : "defeat"
              }
            >
              <div className="pvp-overlay">
                {snapshot.result.winner === snapshot.seat && (
                  <VictoryBadge
                    badgeId={snapshot.members[snapshot.seat]?.badgeId}
                  />
                )}
                <h2>
                  {snapshot.result.winner < 0
                    ? "Partida finalizada"
                    : snapshot.result.winner === snapshot.seat
                      ? "Victoria"
                      : "Derrota"}
                </h2>
                <p>{REASONS[snapshot.result.reason] ?? "Partida finalizada"}</p>
                {snapshot.bot ? (
                  <section aria-label="Resultado de partida">
                    <h3>{snapshot.bot.identity.legendaryBoss ? (snapshot.bot.outcome?.outcome==='WIN'?'Victoria legendaria — RP obtenidos':snapshot.bot.outcome?.outcome==='LOSS'?'Derrota ante jefe legendario':'Encuentro legendario finalizado') : 'Rival'}</h3>
                    <p>
                      {snapshot.bot.outcome ? (
                        <>
                          {snapshot.bot.outcome.rpBefore === undefined && (
                            <>
                              <AnimatedReward
                                to={snapshot.bot.outcome.rpDelta}
                                suffix=" RP"
                              />{" "}
                              ·{" "}
                            </>
                          )}
                          {!masteryFeedback && (
                            <AnimatedReward
                              to={snapshot.bot.outcome.xp}
                              suffix=" XP"
                            />
                          )}
                        </>
                      ) : (
                        "Liquidando recompensa…"
                      )}
                    </p>
                    {snapshot.bot.outcome?.rpBefore !== undefined &&
                      snapshot.bot.outcome.rpAfter !== undefined && (
                        <RankedResult
                          ranked={{
                            rp: [
                              snapshot.bot.outcome.rpBefore,
                              snapshot.bot.outcome.rpBefore,
                            ],
                            outcome: {
                              outcome:
                                snapshot.bot.outcome.outcome === "WIN"
                                  ? "WIN"
                                  : snapshot.bot.outcome.outcome === "LOSS"
                                    ? "LOSS"
                                    : snapshot.bot.outcome.outcome === "ABANDON"
                                      ? "ABANDON"
                                      : "DRAW",
                              rpBefore: snapshot.bot.outcome.rpBefore,
                              rpAfter: snapshot.bot.outcome.rpAfter,
                              rpDelta: snapshot.bot.outcome.rpDelta,
                              capped: snapshot.bot.outcome.rpDelta === 0,
                              milestones: [],
                            },
                          }}
                        />
                      )}
                    {snapshot.bot.outcome?.restrictions.map((x) => (
                      <p key={x}>{x}</p>
                    ))}
                    <small>
                      RP sujeto a límite diario y ascenso solo mediante victoria
                      humana. Track y Premium computan progreso humano.
                    </small>
                  </section>
                ) : (
                  snapshot.ranked && <RankedResult ranked={snapshot.ranked} />
                )}
                {masteryFeedback}
                {matchFriend && onOpponentHistory && (
                  <button
                    onClick={() => onOpponentHistory(matchFriend.username)}
                  >
                    Ver historial contra este jugador
                  </button>
                )}
                <PvpVictoryLines
                  content={DEFAULT_CONTENT}
                  matchKey={pvpMatchKey(snapshot)}
                  heroes={seatHeroes}
                  winnerSeat={snapshot.result.winner}
                />
                <div className="pvp-result-actions">
                  <button
                    onClick={() => {
                      backToRanked();
                    }}
                  >
                    Salir
                  </button>
                  {!snapshot.ranked && !snapshot.bot && (
                    <button
                      disabled={busy}
                      onClick={() => void action("rematch")}
                    >
                      Revancha
                    </button>
                  )}
                </div>
              </div>
            </BattleResultPresentation>
          )}
          {error && (
            <div className="pvp-error" role="alert">
              {error}
              <button onClick={() => setError("")}>Cerrar</button>
            </div>
          )}
        </BattleFrame>
        {matchFriend && <MatchChat friend={matchFriend} />}
      </div>
    );
  if (history && !snapshot)
    return <PvpHistory onBack={() => setHistory(false)} />;
  return (
    <>
      {challengePending&&snapshot&&<RankedChallenge key={snapshot.code} code={snapshot.code} expiresAt={snapshot.expiresAt} ready={snapshot.members[snapshot.seat]?.ready??false} busy={busy||versus} connected={network==='Conectado'&&snapshot.members.length===2&&snapshot.members.every(m=>m.connected)} error={error} onAccept={()=>{if(navigatePlay('pvp',{queue:'ranked'})){useBattleStore.getState().backToMenu();void action('ready');}}} onReject={()=>void exit()}/>}
      {versus && snapshot && (
        <PvpVersus
          room={snapshot}
          onFinish={() => finishVersus(true)}
          onCancel={() => finishVersus(false)}
        />
      )}
      <div hidden={challengePending} inert={versus||challengePending} aria-hidden={versus||challengePending}>
        <PvpLobby
          mobile={mobile}
          room={snapshot}
          hero={hero}
          decks={decks}
          deckId={deckId}
          onCards={() => { if (!loadoutLocked && !snapshot) navigatePlay("cards"); }}
          loadoutLocked={loadoutLocked}
          mode={mode}
          mapId={mapId}
          code={code}
          busy={busy || (!snapshot && queueLocked)}
          network={network}
          error={error}
          onExit={() => void exit()}
          onHistory={() => setHistory(true)}
          queueKind={queueKind}
          onQueueKind={(q) => {
            if (!queueLocked) {
              setQueueKind(q);
              navigatePlay("pvp", {
                queue: q === "RANKED" ? "ranked" : undefined,
              });
            }
          }}
          rankedSlot={
            ranked.profile?.enabled ? (
              <RankedPanel
                mobile={mobile}
                profile={ranked.profile}
                queue={ranked.queue}
                busy={ranked.busy}
                error={ranked.error}
                blocked={
                  pvpChampionRestriction(hero) ||
                  (!deckValid
                    ? "Selecciona un mazo válido para jugar Ranked."
                    : null)
                }
                championName={DEFAULT_CONTENT.heroes[hero]?.name ?? hero}
                onSearch={() => {
                  if (deckValid && deckId) void ranked.search(hero, deckId);
                }}
                onCancel={() => void ranked.cancel()}
              />
            ) : undefined
          }
          onCode={setCode}
          onMap={setMapId}
          customPick={customPick}
          onCustomPick={setCustomPick}
          onRoomMap={(choice) => {
            if (!snapshot || busy) return;
            setBusy(true);
            setError("");
            void api("map", { code: snapshot.code, ...choice })
              .then((next) => renderSnapshot(next))
              .catch((e: Error) => setError(e.message))
              .finally(() => setBusy(false));
          }}
          onMode={(next) => {
            setMode(next);
            // Keep the visual choice legal when a future map supports only one mode.
            if (
              !PVP_MAPS.find((map) => map.id === mapId)?.allowedModes.includes(
                next,
              )
            )
              setMapId(
                PVP_MAPS.find((map) => map.allowedModes.includes(next))!.id,
              );
          }}
          onHero={(id) => {
            if (loadoutLocked) return;
            const nextDeck = deckSummaries(
              profile,
              id,
              DEFAULT_CONTENT,
              DECK_RULES,
            ).find((d) => d.isDefault)?.deckId;
            if (!snapshot) {
              useBattleStore.getState().selectChampion(id);
            } else
              void api("loadout", { code, heroId: id, deckId: nextDeck })
                .then((next) => {
                  useBattleStore.getState().selectChampion(id);
                  renderSnapshot(next);
                })
                .catch((e) => setError(e.message));
          }}
          onAction={(path) => void action(path)}
        />
      </div>
    </>
  );
}
