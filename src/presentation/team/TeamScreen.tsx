import {drawRitual,classifyDraws} from '../cards/drawRitual';
import {BattlePileBank} from '../battle/BattlePileZones';
import { useEffect, useRef, useState } from 'react';
import { GameEngine, deckSummaries, COMPETITIVE_DECK_RULES as DECK_RULES, type Command } from '../../game';
import { READINESS_PROTOCOL } from '../../protocol/battleReadiness';
import { CONTENT_RELEASE } from '../../game/pvp/content-release';
import { needsRivalChoice } from '../../game/team/team-battle';
import { teamPresentationContent } from '../../game/team/team-content';
import { worldFrozenCard } from '../../game/domain/cards/world-frozen';
import { TEAM_MAPS, customTeamMap, teamMap, teamScenario, type TeamMapDefinition } from '../../game/team/team-maps';
import { PRESENTATION_CONTENT as DEFAULT_CONTENT } from '../qa/shapeshifter/runtime';
import { CLOUD_CONFIG } from '../cloud/config';
import { useBattleStore, championUsableIn, warriorReleasedIn } from '../store/battleStore';
import { championReleased } from '../campaignRelease';
import { championsIn, championPortrait } from '../assets/champions';
import { presentationBus } from '../events/presentationBus';
import { rememberUnits, describeEvent } from '../react/format';
import { BattleFrame } from '../battle/BattleFrame';
import { BattleRail } from '../battle/BattleRails';
import { BattleScenery } from '../react/components/BattleScenery';
import { BoardView } from '../react/components/BoardView';
import { HeroPanel, HandBar, CombatLog } from '../react/components/Hud';
import { PauseMenu } from '../react/components/PauseMenu';
import { TacticalOverview } from '../react/components/TacticalOverview';
import { BattleResultPresentation } from '../results/BattleResultPresentation';
import { encounterIdentity, presentationSceneId } from '../assets/visualIdentity';
import { LobbyMapGrid, CustomMapPicker, pickKey, type CustomPick } from '../maps/LobbyMapPicker';
import { navigatePlay } from '../play/navigation';
import { AllyHand, ChainPanel, RivalPicker, TeamMobileBar, TeamParticipants, TeamTurnOrder } from './TeamHud';
import { teamApi, teamInvites, type TeamHistoryEntry, type TeamInviteView, type TeamSnapshot } from './teamApi';
import '../react/components/BattleStyles';
import '../../styles/pvp.css';
import '../../styles/lobby-custom-maps.css';
import '../../styles/team-battle.css';

/** 2v2 presentation: same rules, the Seal shows its chain text (1v1 keeps its own). */
const TEAM_CONTENT = teamPresentationContent(DEFAULT_CONTENT);

const LAST_TEAM_ROOM = 'rpg-go-tactics:team-room';
const TEAM_LABEL = ['Equipo A', 'Equipo B'] as const;
const REASONS: Record<string, string> = {
  CHAMPIONS_DEFEATED: 'Todos los campeones de un equipo fueron derrotados.',
  ABANDONED: 'Un equipo se quedó sin campeones activos (abandono o desconexión).',
  DECK_OUT: 'Un equipo se quedó sin campeones activos (sin cartas que robar).',
  MATCH_EXPIRED: 'La partida alcanzó su tiempo máximo.',
};
const ERRORS: Record<string, string> = {
  NOT_PLAYER_TURN: 'No tienes la acción ahora mismo.',
  PLAYER_DISCONNECTED: 'Esperando a que un jugador se reconecte.',
  STALE_VERSION: 'La partida avanzó; sincronizando.',
  TURN_EXPIRED: 'Tu turno terminó.',
  INVALID_TARGET: 'Acción no válida.',
  BATTLE_PREPARING: 'Preparando el campo de batalla…',
};
const mapOf = (s: TeamSnapshot): TeamMapDefinition => (s.customMap ? customTeamMap(s.customMap) : teamMap(s.mapId));

/**
 * Arcane Team Battles 1.0 — private 2v2. Lobby (code, invites, teams, map, champion, «Listo»)
 * and the four-player battle. The server is the only authority: this screen renders the seat's
 * private projection and sends intents; it never computes teams, turns, results or deadlines.
 */
export function TeamScreen({ onExit }: { onExit(): void }) {
  const profile = useBattleStore((s) => s.profile);
  const warriorReleased = useBattleStore(warriorReleasedIn);
  const [snapshot, setSnapshot] = useState<TeamSnapshot | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [network, setNetwork] = useState('Sin sala');
  const [clock, setClock] = useState(Date.now());
  const [rivalFor, setRivalFor] = useState<Command | null>(null);
  const [lastChain, setLastChain] = useState<{ link: number; outcome: string }[] | null>(null);
  const [history, setHistory] = useState<TeamHistoryEntry[] | null>(null);
  const [mapId, setMapId] = useState(TEAM_MAPS[0]!.id);
  const [customPick, setCustomPick] = useState<CustomPick | null>(null);
  const [available, setAvailable] = useState(true);
  const socket = useRef<WebSocket | null>(null), latest = useRef<TeamSnapshot | null>(null), pending = useRef<{ id: string; version: number; command: Command } | null>(null);
  /** Local display only (budget countdown while this client is offline); the server decides. */
  const offlineSince = useRef<number | null>(null);
  useEffect(() => { offlineSince.current = network === 'Conectado' ? null : (offlineSince.current ?? Date.now()); }, [network]);
  const lastRevision = useRef(-1), alive = useRef(true), retry = useRef<ReturnType<typeof setTimeout> | null>(null), generation = useRef(0), readinessSent = useRef(0);
  const hero = (snapshot?.seats[snapshot.seat] && !snapshot.seats[snapshot.seat]!.empty ? (snapshot.seats[snapshot.seat] as { heroId: string }).heroId : null) ?? profile.selectedChampionId;
  const decks = deckSummaries(profile, hero, DEFAULT_CONTENT, DECK_RULES);
  const deckId = decks.find((d) => d.isDefault)?.deckId;

  useEffect(() => { const t = setInterval(() => setClock(Date.now()), 250); return () => clearInterval(t); }, []);
  useEffect(() => {
    alive.current = true;
    const last = localStorage.getItem(LAST_TEAM_ROOM);
    void teamApi<{ code: string | null; available?: boolean }>('active').then((r) => { setAvailable(r.available !== false); if (r.code && alive.current) void open(r.code); else if (last) localStorage.removeItem(LAST_TEAM_ROOM); }).catch(() => {});
    return () => {
      drawRitual.reset();
      alive.current = false;
      if (retry.current) clearTimeout(retry.current);
      socket.current?.close();
      useBattleStore.setState({ onlineCommand: null, engine: null, state: null });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function render(next: TeamSnapshot, live = false) {
    if (next.version < lastRevision.current) return;
    const fresh = next.version > lastRevision.current;
    lastRevision.current = next.version;
    const previous = latest.current?.game;
    latest.current = next;
    setSnapshot(next);
    setCode(next.code);
    if (fresh) pending.current = null;
    setBusy(false);
    const resolved = next.events.filter((e) => e.type === 'CHAIN_LINK_RESOLVED').map((e) => ({ link: (e as { link: number }).link, outcome: (e as { outcome: string }).outcome }));
    if (resolved.length) setLastChain(resolved);
    else if (next.game?.team.chain) setLastChain(null);
    if (!next.game) return;
    const state = next.game;
    rememberUnits(useBattleStore.getState().state ?? state);
    const engine = GameEngine.fromSnapshot(state, TEAM_CONTENT, teamScenario(mapOf(next)));
    useBattleStore.setState({
      engine, state, mode: null, selectedCardUid: null, pairSelection: null, aim: null, introLocked: false,
      readinessLocked: !!next.preparation && next.preparation.phase !== 'ACTIVE', introReached: ['unlock'], notice: null, onlineCommand: send,
      log: next.events.filter((e) => e.type === 'CARD_PLAYED' || e.type === 'UNIT_DAMAGED').map((e, i) => ({ id: next.version * 100 + i, text: describeEvent(e, state)?.text ?? e.type, tone: 'info' })),
    });
    if (fresh && next.events.length) presentationBus.publish(next.events, state, { key: `team:${next.matchId}:${next.version}`, live, before: previous ?? undefined });
    if(fresh&&next.events.some(e=>e.type==='CARD_PLAYED'&&e.cardId==='winter_call'&&e.casterId===state.player.heroId))drawRitual.enqueue(classifyDraws({events:next.events,state,previous,content:TEAM_CONTENT,online:true,live,revision:`team:${next.matchId}:${next.version}`}));
  }
  function send(command: Command) {
    drawRitual.complete();
    const s = latest.current, ws = socket.current;
    if (!s?.game || pending.current || ws?.readyState !== WebSocket.OPEN) return;
    const responding = command.type === 'SILENCE_RESPONSE' && !!s.game.responseWindow;
    if (command.type === 'SILENCE_RESPONSE' && !command.pass && command.discardUid === s.game.team.chain?.reservedUid) {
      setError('Esa carta espera su resolución en la cadena: elige otra carta como coste.');
      return;
    }
    if (s.game.phase !== 'PLAYER' && !responding) return;
    // Rival-zone cards name ONE of the two enemies (chosen here, validated by the server).
    if ((command.type === 'PLAY_CARD' || command.type === 'SEARCH_SUMMON') && !command.rivalId) {
      const card = s.game.player.hand.find((c) => c.uid === command.cardUid);
      const def = card ? DEFAULT_CONTENT.cards[card.cardId] : undefined;
      const caster = s.game.units.find((u) => u.id === s.game!.player.heroId);
      const enemies = s.game.team.order.filter((x) => x % 2 !== s.seat % 2 && s.game!.team.seats[x]!.status === 'ACTIVE');
      if (def && needsRivalChoice(worldFrozenCard(def, caster)) && enemies.length > 1) { setRivalFor(command); return; }
    }
    const action = { id: crypto.randomUUID(), version: s.version, command };
    pending.current = action;
    setBusy(true);
    ws.send(JSON.stringify(action));
  }
  async function connect(room: string) {
    const gen = ++generation.current;
    if (retry.current) clearTimeout(retry.current);
    const old = socket.current;
    socket.current = null;
    old?.close();
    setNetwork('Conectando…');
    try {
      const token = await teamApi<{ ticket: string }>('connect', { code: room });
      if (!alive.current || gen !== generation.current) return;
      const url = new URL(CLOUD_CONFIG.apiUrl + '/api/tactics/team/socket');
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      url.searchParams.set('code', room);
      url.searchParams.set('ticket', token.ticket);
      url.searchParams.set('clientRelease', CONTENT_RELEASE);
      url.searchParams.set('teamProtocol', 'team-battles-1');
      const ws = new WebSocket(url);
      socket.current = ws;
      ws.onopen = () => { setNetwork('Conectado'); localStorage.setItem(LAST_TEAM_ROOM, room); if (pending.current) ws.send(JSON.stringify(pending.current)); };
      let initial = true;
      ws.onmessage = (e) => {
        if (socket.current !== ws) return;
        const msg = JSON.parse(e.data);
        if (msg.type === 'snapshot') { render(msg, !initial); initial = false; }
        else if (msg.type === 'pong') { if (msg.version > lastRevision.current) ws.send(JSON.stringify({ type: 'resync' })); }
        else if (msg.type === 'ack') { pending.current = null; setBusy(false); }
        else if (msg.type === 'error') { setError(ERRORS[msg.message] ?? msg.message ?? 'No se pudo aplicar la acción.'); pending.current = null; setBusy(false); ws.send(JSON.stringify({ type: 'resync' })); }
      };
      ws.onclose = () => {
        if (!alive.current || socket.current !== ws) return;
        setNetwork('Reconectando…');
        setBusy(false);
        retry.current = setTimeout(() => void connect(room), 1500);
      };
      ws.onerror = () => ws.close();
    } catch (e) {
      if (gen !== generation.current) return;
      setNetwork('Sin conexión · ' + (e instanceof Error ? e.message : 'Error'));
      if (alive.current && latest.current) retry.current = setTimeout(() => void connect(room), 3000);
    }
  }
  // Liveness probe: a lost push is recovered with an authoritative resync.
  useEffect(() => {
    const t = setInterval(() => { if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: 'ping' })); }, 10_000);
    return () => clearInterval(t);
  }, []);
  // 4-client readiness: acknowledge only once the field is really on screen.
  useEffect(() => {
    const prep = snapshot?.preparation, ws = socket.current;
    if (!prep || prep.phase !== 'PREPARING' || prep.ready || !ws || ws.readyState !== WebSocket.OPEN || document.hidden) return;
    const frame = requestAnimationFrame(() => {
      if (!document.querySelector('.team-battle .hero-vitals') || Date.now() - readinessSent.current < 900) return;
      readinessSent.current = Date.now();
      ws.send(JSON.stringify({ type: 'battle-ready', protocol: READINESS_PROTOCOL, matchId: prep.id }));
    });
    return () => cancelAnimationFrame(frame);
  }, [snapshot, clock]);

  async function open(room: string) {
    lastRevision.current = -1;
    try { render(await teamApi('state?code=' + encodeURIComponent(room))); } catch { /* the socket snapshot follows */ }
    void connect(room);
  }
  async function run<T>(fn: () => Promise<T>) {
    setBusy(true);
    setError('');
    try { return await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Error'); return null; } finally { setBusy(false); }
  }
  const create = () => run(async () => {
    const next = await teamApi('create', { heroId: hero, deckId, ...(customPick ? { customMap: customPick.selector } : { mapId }) });
    render(next);
    void connect(next.code);
  });
  const join = (room: string) => run(async () => {
    const next = await teamApi('join', { code: room.toUpperCase(), heroId: hero, deckId });
    render(next);
    void connect(next.code);
  });
  const leave = () => run(async () => {
    const s = latest.current;
    if (s) await teamApi('leave', { code: s.code }).catch(() => null);
    localStorage.removeItem(LAST_TEAM_ROOM);
    generation.current++;
    socket.current?.close();
    socket.current = null;
    latest.current = null;
    lastRevision.current = -1;
    setSnapshot(null);
    useBattleStore.setState({ onlineCommand: null, engine: null, state: null });
  });

  const game = snapshot?.game;
  const engine = useBattleStore((s) => s.engine);
  if (snapshot?.preparation?.phase === 'ABORTED' && !game)
    return <section className="pvp-overlay" role="alert"><h2>No se pudo preparar el combate</h2><p>Volvéis a la sala. No se registró resultado.</p></section>;
  if (game && engine && snapshot) {
    const arena = mapOf(snapshot);
    const sceneTheme = game.mapAmbience ? encounterIdentity(presentationSceneId(game)).theme : 'duel';
    const finished = !!snapshot.result;
    const seconds = snapshot.deadline ? Math.max(0, Math.ceil((snapshot.deadline - clock) / 1000)) : null;
    const ownTeam = snapshot.seat % 2;
    const tone = !snapshot.result ? 'ended' : snapshot.result.winnerTeam === -1 ? 'ended' : snapshot.result.winnerTeam === ownTeam ? 'victory' : 'defeat';
    return (
      <div className="pvp-match-layout team-match-layout">
        <BattleFrame className="pvp-battle team-battle" data-team-battle="2v2" data-pvp-map={snapshot.mapId} data-map-ambience={game.mapAmbience ?? undefined} data-theme={sceneTheme} data-intro="done" data-reveal="unlock deal" data-action={busy ? 'resolving' : 'normal'} data-preparation={snapshot.preparation?.phase ?? 'ACTIVE'}>
          <BattleScenery theme={sceneTheme} />
          <BattleRail slot="map"><TacticalOverview state={game} /></BattleRail>
          <header className="top-bar team-top-bar">
            <BattleRail slot="hero"><HeroPanel state={game} engine={engine} finished={finished} /></BattleRail>
            <BattleRail slot="header">
              <div className="panel pvp-turn team-turn-panel">
                <TeamTurnOrder game={game} />
                <small>Ronda {game.round} · {network}{seconds !== null && !game.team.chain ? ` · ${seconds}s` : ''}{game.team.chain ? ' · turno en pausa' : ''}</small>
              </div>
            </BattleRail>
            <BattleRail slot="enemy"><TeamParticipants game={game} seats={snapshot.seats} engine={engine} /></BattleRail>
          </header>
          {snapshot.preparation?.phase === 'PREPARING' && <div className="battle-preparation-status" role="status">Preparando el campo de batalla para los cuatro jugadores…</div>}
          <main className="battle-main">
            <div className="board-column">
              <BoardView finished={finished} focusedEnemyId={null} cameraOrigin={arena.spawns[snapshot.seat]} />
            </div>
          </main>
          <div className="team-discard-zones" aria-label="Descartes de los cuatro participantes">{game.publicDiscardZones?.map(zone=><BattlePileBank key={zone.heroId} state={game} content={engine.content} zone={zone}/>)}</div>
          <TeamMobileBar game={game} />
          <ChainPanel game={game} engine={engine} clock={clock} lastResolution={lastChain} />
          <AllyHand game={game} engine={engine} />
          <BattleRail slot="log"><CombatLog /></BattleRail>
          <BattleRail slot="pause"><PauseMenu online onExit={() => navigatePlay('hub')} onSurrender={!finished && network === 'Conectado' ? () => socket.current?.send(JSON.stringify({ type: 'surrender' })) : undefined} /></BattleRail>
          <HandBar key={`team-hand:${snapshot.matchId}`} audioBattleId={`team:${snapshot.matchId}`} battleReady={!snapshot.preparation || snapshot.preparation.phase === 'ACTIVE'} state={game} engine={engine} />
          {rivalFor && (rivalFor.type === 'PLAY_CARD' || rivalFor.type === 'SEARCH_SUMMON') && (
            <RivalPicker game={game} engine={engine} cardId={game.player.hand.find((c) => c.uid === rivalFor.cardUid)?.cardId ?? ''}
              onCancel={() => { setRivalFor(null); useBattleStore.setState({ selectedCardUid: null, aim: null }); }}
              onPick={(rivalId) => { const c = rivalFor; setRivalFor(null); send({ ...c, rivalId } as Command); }} />
          )}
          {(network !== 'Conectado' || snapshot.seats.some((s) => !s.empty && !s.connected && s.status === 'ACTIVE')) && !finished && (
            <div className="team-wait" role="status">
              {network !== 'Conectado'
                ? `Reconectando… Tu presupuesto de desconexión: ${Math.max(0, Math.ceil(((snapshot.disconnectBudgetMs ?? 120_000) - (offlineSince.current ? clock - offlineSince.current : 0)) / 1000))} s`
                : snapshot.seats.filter((s) => !s.empty && !s.connected && s.status === 'ACTIVE').map((s) => !s.empty && `${s.label} ${s.name} desconectado: ${Math.max(0, Math.ceil(((s.reconnectDeadline ?? clock) - clock) / 1000))} s para volver`).join(' · ')}
              {network === 'Conectado' && <small> · Turno en pausa. Si el plazo vence, solo ese jugador queda eliminado. Tu presupuesto: {Math.ceil((snapshot.disconnectBudgetMs ?? 0) / 1000)} s</small>}
            </div>
          )}
          {snapshot.result && (
            <BattleResultPresentation allowSkip key={`team-result:${snapshot.matchId}`} identity={`team:${snapshot.matchId}`} tone={tone}>
              <div className="pvp-overlay team-result">
                <h2>{snapshot.result.winnerTeam === -1 ? 'Empate' : snapshot.result.winnerTeam === ownTeam ? 'Victoria de tu equipo' : 'Derrota de tu equipo'}</h2>
                <p>{snapshot.result.winnerTeam === -1 ? 'Ningún equipo conserva campeones activos.' : `Gana el ${TEAM_LABEL[snapshot.result.winnerTeam]}.`} {REASONS[snapshot.result.reason] ?? ''}</p>
                <ul className="team-result-seats">
                  {snapshot.seats.map((s) => !s.empty && (
                    <li key={s.seat} data-team={s.team}>{s.label} · {s.name} · {DEFAULT_CONTENT.heroes[s.heroId]?.name} · {s.status === 'ACTIVE' ? 'En pie' : s.status === 'DEFEATED' ? 'Derrotado' : s.status === 'DECKED_OUT' ? 'Sin mazo' : s.status === 'DISCONNECTED' ? 'Desconexión agotada' : 'Abandonó'}</li>
                  ))}
                </ul>
                <p className="team-no-rewards">Batalla por Equipos privada: esta modalidad no entrega recompensas, RP, experiencia ni maestría.</p>
                <div className="pvp-result-actions"><button type="button" onClick={() => void leave()}>Salir</button></div>
              </div>
            </BattleResultPresentation>
          )}
          {error && <div className="pvp-error" role="alert">{error}<button onClick={() => setError('')}>Cerrar</button></div>}
        </BattleFrame>
      </div>
    );
  }
  if (history) return <TeamHistory entries={history} onBack={() => setHistory(null)} />;
  return (
    <TeamLobby
      snapshot={snapshot} code={code} busy={busy || (!available && !snapshot)} error={!available && !snapshot ? 'Las Batallas por Equipos todavía no están disponibles para tu cuenta.' : error} network={network} hero={hero} deckId={deckId}
      champions={championsIn(DEFAULT_CONTENT, (id) => championReleased(id, warriorReleased)).filter((c) => c.availability === 'AVAILABLE' && championUsableIn(useBattleStore.getState(), c.heroId)).map((c) => c.heroId)}
      mapId={mapId} customPick={customPick} onMap={(id) => { setMapId(id); setCustomPick(null); }} onCustomPick={setCustomPick}
      onCode={setCode} onCreate={() => void create()} onJoin={(c) => void join(c)} onLeave={() => void leave()} onExit={onExit}
      onHistory={() => void run(async () => setHistory((await teamApi<{ matches: TeamHistoryEntry[] }>('history')).matches))}
      onHero={(id) => {
        useBattleStore.getState().selectChampion(id);
        const s = latest.current;
        if (s) void run(async () => render(await teamApi('loadout', { code: s.code, heroId: id, deckId: deckSummaries(profile, id, DEFAULT_CONTENT, DECK_RULES).find((d) => d.isDefault)?.deckId })));
      }}
      onReady={(ready) => { const s = latest.current; if (s) void run(async () => render(await teamApi(ready ? 'ready' : 'loadout', { code: s.code, heroId: hero, deckId, mapRef: s.mapId }))); }}
      onSeat={(seat, from) => { const s = latest.current; if (s) void run(async () => render(await teamApi('seat', { code: s.code, seat, ...(from === undefined ? {} : { from }) }))); }}
      onRoomMap={(choice) => { const s = latest.current; if (s) void run(async () => render(await teamApi('map', { code: s.code, ...choice }))); }}
      onInvite={(username) => run(async () => { const s = latest.current; if (s) await teamInvites.send(username, s.code); return true; })}
      onAcceptInvite={(invite) => void run(async () => { const r = await teamInvites.act(invite.inviteId, 'accept'); if (r.code) await open(r.code); })}
    />
  );
}

function TeamLobby(p: {
  snapshot: TeamSnapshot | null; code: string; busy: boolean; error: string; network: string; hero: string; deckId?: string; champions: string[];
  mapId: string; customPick: CustomPick | null; onMap(id: string): void; onCustomPick(p: CustomPick | null): void;
  onCode(c: string): void; onCreate(): void; onJoin(code: string): void; onLeave(): void; onExit(): void; onHistory(): void;
  onHero(id: string): void; onReady(ready: boolean): void; onSeat(seat: number, from?: number): void;
  onRoomMap(choice: { mapId: string } | { customMap: CustomPick['selector'] }): void;
  onInvite(username: string): Promise<unknown>; onAcceptInvite(invite: TeamInviteView): void;
}) {
  const s = p.snapshot;
  const [friends, setFriends] = useState<{ username: string; presence?: string }[]>([]);
  const [incoming, setIncoming] = useState<TeamInviteView[]>([]);
  const [sent, setSent] = useState<string[]>([]);
  const [moving, setMoving] = useState<number | null>(null);
  const [changingMap, setChangingMap] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => void teamInvites.list().then((r) => { if (!live) return; setIncoming(r.teamInvites?.incoming ?? []); setFriends(r.friends ?? []); }).catch(() => {});
    load();
    const t = setInterval(load, 8000);
    return () => { live = false; clearInterval(t); };
  }, []);
  const me = s?.seats[s.seat];
  const host = !!s && s.host === s.seat;
  const mine = me && !me.empty ? me : null;
  const official = (id: string) => TEAM_MAPS.find((m) => m.id === id);
  const roomMap = s ? (s.customMap ? { name: s.customMap.name, layout: s.customMap.map.layout, tag: `Personalizado · rev. ${s.customMap.revision}` } : { name: official(s.mapId)?.name ?? s.mapId, layout: official(s.mapId)?.layout ?? [], tag: 'Oficial 2v2' }) : null;
  const mapCards = (onPick: (id: string) => void, selected: string | null) => (
    <div className="lobby-map-cards">
      {TEAM_MAPS.map((m) => (
        <button key={m.id} type="button" className="lobby-map-card" aria-pressed={selected === m.id} disabled={p.busy} onClick={() => onPick(m.id)}>
          <LobbyMapGrid layout={m.layout} label={m.name} />
          <b>{m.name}</b>
          <span className="lobby-tags"><span>Oficial · 4 posiciones</span></span>
          <small>{m.description}</small>
        </button>
      ))}
    </div>
  );
  return (
    <section className="team-lobby" aria-label="Batalla por Equipos 2v2">
      <header className="team-lobby-head">
        <button type="button" onClick={p.onExit}>‹ PvP</button>
        <div>
          <small>RPG-GO TACTICS · ARENA PRIVADA</small>
          <h1>Batalla por Equipos — 2v2</h1>
          <p>Cuatro campeones, dos equipos. Turnos A1 → B1 → A2 → B2. Sin recompensas: partida privada entre amigos.</p>
        </div>
        <span className="lobby-network" role="status"><i data-connected={p.network === 'Conectado'} />{p.busy ? 'Preparando…' : p.network}</span>
        {!s && <button type="button" className="lobby-history" onClick={p.onHistory}>Historial 2v2</button>}
      </header>
      {p.error && <p className="lobby-error" role="alert">{p.error}</p>}
      <section className="team-champion" aria-label="Tu campeón">
        <h2>Tu campeón</h2>
        <div className="team-champion-list">
          {p.champions.map((id) => (
            <button key={id} type="button" aria-pressed={p.hero === id} disabled={p.busy || !!mine?.ready || !!s?.game} onClick={() => p.onHero(id)}>
              <img src={championPortrait(id)} alt="" draggable={false} />
              <span>{DEFAULT_CONTENT.heroes[id]?.name}</span>
            </button>
          ))}
        </div>
        <small>Mazo: el predeterminado de este campeón (40 cartas, validado por el servidor).</small>
      </section>
      {!s ? (
        <div className="team-entry">
          <section aria-labelledby="team-map-title">
            <h2 id="team-map-title">Campo de batalla</h2>
            {mapCards(p.onMap, p.customPick ? null : p.mapId)}
            <CustomMapPicker team selected={pickKey(p.customPick)} disabled={p.busy} onPick={p.onCustomPick} />
          </section>
          <div className="team-entry-actions">
            <button type="button" className="lobby-primary" disabled={p.busy || !p.deckId} onClick={p.onCreate}>Crear sala 2v2</button>
            <form onSubmit={(e) => { e.preventDefault(); p.onJoin(p.code); }}>
              <label htmlFor="team-code">Unirse por código</label>
              <input id="team-code" value={p.code} onChange={(e) => p.onCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))} placeholder="T•••••••" autoComplete="off" spellCheck={false} />
              <button type="submit" disabled={p.busy || p.code.length !== 8}>Unirse</button>
            </form>
          </div>
          {incoming.length > 0 && (
            <section className="team-invites" aria-label="Invitaciones 2v2 recibidas">
              <h2>Invitaciones 2v2</h2>
              {incoming.map((i) => (
                <article key={i.inviteId}>
                  <span><b>{i.from}</b> te invita a su sala · {i.customMap ? `${i.customMap.name} (personalizado rev. ${i.customMap.revision})` : official(i.mapId)?.name ?? i.mapId}</span>
                  <button type="button" disabled={p.busy} onClick={() => p.onAcceptInvite(i)}>Aceptar</button>
                  <button type="button" disabled={p.busy} onClick={() => void teamInvites.act(i.inviteId, 'reject').then(() => setIncoming((list) => list.filter((x) => x.inviteId !== i.inviteId)))}>Rechazar</button>
                </article>
              ))}
            </section>
          )}
        </div>
      ) : (
        <div className="team-room">
          <div className="team-room-code"><span>Código de sala</span><b className="pvp-code">{s.code}</b></div>
          <div className="team-teams">
            {[0, 1].map((team) => (
              <section key={team} className="team-column" data-team={team} aria-label={TEAM_LABEL[team]}>
                <h2>{team === 0 ? '◆' : '✕'} {TEAM_LABEL[team]}</h2>
                {[team, team + 2].map((seat) => {
                  const m = s.seats[seat]!;
                  return (
                    <article key={seat} className="team-seat" data-empty={m.empty || undefined} data-own={seat === s.seat || undefined}>
                      <span className="team-seat-label">{m.label}</span>
                      {m.empty ? (
                        <>
                          <span className="team-seat-empty">Posición libre</span>
                          <button type="button" disabled={p.busy || !!s.game} onClick={() => p.onSeat(seat, moving ?? undefined)}>{moving !== null ? 'Mover aquí' : 'Ocupar'}</button>
                        </>
                      ) : (
                        <>
                          <img src={championPortrait(m.heroId)} alt="" draggable={false} />
                          <span className="team-seat-who"><b>{m.name}{m.host ? ' · Anfitrión' : ''}</b><small>{DEFAULT_CONTENT.heroes[m.heroId]?.name}</small></span>
                          <span className="team-seat-state" data-ready={m.ready || undefined}>{m.connected ? '● Conectado' : '○ Desconectado'} · {m.ready ? 'Listo' : 'Preparando'}</span>
                          {host && !s.game && (
                            <span className="team-seat-actions">
                              {seat !== s.seat && <button type="button" disabled={p.busy} onClick={() => setMoving(moving === seat ? null : seat)}>{moving === seat ? 'Cancelar' : 'Mover'}</button>}
                              {moving !== null && moving !== seat && <button type="button" disabled={p.busy} onClick={() => { p.onSeat(seat, moving); setMoving(null); }}>Intercambiar</button>}
                            </span>
                          )}
                        </>
                      )}
                    </article>
                  );
                })}
              </section>
            ))}
          </div>
          <section className="team-room-map" aria-label="Mapa de la sala">
            <h2>Campo de batalla</h2>
            {roomMap && <div className="lobby-room-map"><LobbyMapGrid layout={roomMap.layout} label={roomMap.name} /><b>{roomMap.name}</b><small>{roomMap.tag}</small></div>}
            {host && !s.game && <button type="button" disabled={p.busy} onClick={() => setChangingMap((v) => !v)}>{changingMap ? 'Cerrar' : 'Cambiar mapa'}</button>}
            {host && changingMap && !s.game && (
              <>
                {mapCards((id) => { p.onRoomMap({ mapId: id }); setChangingMap(false); }, s.customMap ? null : s.mapId)}
                <CustomMapPicker team selected={null} disabled={p.busy} onPick={(pick) => { p.onRoomMap({ customMap: pick.selector }); setChangingMap(false); }} />
              </>
            )}
            <small>Cambiar el mapa, los equipos o un campeón anula los «Listo».</small>
          </section>
          {!s.game && s.seats.some((x) => x.empty) && (
            <section className="team-friends" aria-label="Invitar amigos">
              <h2>Invitar amigos</h2>
              {friends.length ? friends.map((f) => (
                <button key={f.username} type="button" disabled={p.busy || sent.includes(f.username)} onClick={() => void p.onInvite(f.username).then((ok) => { if (ok) setSent((x) => [...x, f.username]); })}>
                  {f.username}{f.presence === 'ONLINE' ? ' · en línea' : ''}{sent.includes(f.username) ? ' · invitado' : ''}
                </button>
              )) : <p>Comparte el código de sala con tus amigos.</p>}
            </section>
          )}
          <footer className="team-room-actions">
            <button type="button" onClick={p.onLeave} disabled={p.busy}>{host && !s.game ? 'Cerrar sala' : 'Salir'}</button>
            {mine && !s.game && (
              <button type="button" className="lobby-primary" disabled={p.busy || !p.deckId || p.network !== 'Conectado'} onClick={() => p.onReady(!mine.ready)}>
                {mine.ready ? 'Cancelar «Listo»' : 'Estoy listo'}
              </button>
            )}
            <small>{s.seats.filter((x) => !x.empty).length}/4 jugadores · {s.seats.filter((x) => !x.empty && x.ready).length}/4 listos</small>
          </footer>
        </div>
      )}
    </section>
  );
}

function TeamHistory({ entries, onBack }: { entries: TeamHistoryEntry[]; onBack(): void }) {
  const wins = entries.filter((e) => e.result === 'WIN').length, losses = entries.filter((e) => e.result === 'LOSS').length;
  return (
    <section className="team-history" aria-label="Historial de Batallas por Equipos">
      <header><button type="button" onClick={onBack}>‹ Volver</button><h1>Historial 2v2</h1></header>
      <p className="team-history-stats">Batallas por Equipos (aparte del 1v1 y Ranked): {wins} victorias · {losses} derrotas · {entries.length - wins - losses} empates</p>
      {!entries.length && <p>Todavía no has jugado Batallas por Equipos.</p>}
      <ol>
        {entries.map((e) => (
          <li key={e.matchId} data-result={e.result}>
            <b>{e.result === 'WIN' ? 'Victoria' : e.result === 'LOSS' ? 'Derrota' : 'Empate'}</b>
            <span>{e.mapKind === 'CUSTOM' ? 'Mapa personalizado' : TEAM_MAPS.find((m) => m.id === e.mapId)?.name ?? e.mapId} · {e.rounds} rondas · {new Date(e.finishedAt).toLocaleString()}</span>
            <small>{[0, 1].map((t) => `${TEAM_LABEL[t]}: ${e.players.filter((x) => x.team === t).map((x) => `${x.name} (${DEFAULT_CONTENT.heroes[x.heroId]?.name ?? x.heroId})`).join(', ')}`).join(' — ')}</small>
          </li>
        ))}
      </ol>
    </section>
  );
}
