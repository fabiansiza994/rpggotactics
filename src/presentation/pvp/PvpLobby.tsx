import {useCosmeticView} from '../cosmetics/cardCosmetics';
import type { ChampionDeckSummary } from "../../game";
import "../../styles/my-decks.css";
import { pvpChampionRestriction } from "./eligibility";
import { CampaignChampionSelector } from "../react/components/CampaignChampionSelector";
import { PRESENTATION_CONTENT as DEFAULT_CONTENT } from "../qa/shapeshifter/runtime";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { activeDeck, COMPETITIVE_DECK_RULES as DECK_RULES, deckSize, heroProfile } from "../../game";
import { type PvpMode } from "../../game/pvp/dominion";
import {
  PVP_MAPS,
  mapScenario,
  pvpMap,
  type PvpMapDefinition,
} from "../../game/pvp/maps";
import { championsIn, championPortrait, championOf } from "../assets/champions";
import { RankedAvatar } from "../profile/RankedAvatar";
import { useAvatarStore } from "../profile/avatarStore";
import { ProfileFrame } from "../shop/ProfileFrame";
import { RankedCrest } from "../ranked/RankedCosmetics";
import { ENVIRONMENT_PAINTINGS } from "../assets/paintedAssets";
import { loadSession } from "../cloud/session";
import {
  championUsableIn,
  useBattleStore,
  warriorReleasedIn,
} from "../store/battleStore";
import { championReleased } from "../campaignRelease";
import { GameIcon } from "../react/components/GameIcon";
import { TeamEntryCard } from "../team/TeamEntryCard";
import { QueueTabs, RankedIntro, type QueueKind } from "../ranked/RankedViews";
import { MasteryTitleLabel, OwnMasteryTitle } from "../mastery/MasteryViews";
import type { RankedSnapshot } from "../ranked/rankedApi";
import "../../styles/pvp-lobby.css";
import "../../styles/ranked-mobile-21.css";
import { CustomMapPicker, pickKey, type CustomPick } from "../maps/LobbyMapPicker";
import { customPvpMap, roomPvpMap, type RoomCustomMap } from "../../game/maps/custom-map";

export interface LobbyRoom {
  code: string;
  mode: PvpMode;
  mapId: string;
  /** Arcane Map Builder: the frozen custom revision of this room (null/absent = official arena). */
  customMap?: RoomCustomMap | null;
  seat: number;
  /** frameId: the member's equipped profile frame (public cosmetic, resolved by the server). */
  /** titleId: equipped mastery title (public catalog id, resolved by the server). */
  members: {
    kind?: "HUMAN" | "BOT";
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
  /** Ranked Preseason room (server-created by the queue); absent/null = casual. */
  ranked?: RankedSnapshot | null;
}
interface Props {
  mobile?: boolean;
  room: LobbyRoom | null;
  hero: string;
  decks?: ChampionDeckSummary[];
  deckId?: string;
  onCards?: () => void;
  loadoutLocked?: boolean;
  mode: PvpMode;
  mapId: string;
  code: string;
  busy: boolean;
  network: string;
  error: string;
  onHero: (id: string) => void;
  onMode: (mode: PvpMode) => void;
  onMap: (id: string) => void;
  onCode: (code: string) => void;
  onAction: (action: string) => void;
  onExit: () => void;
  /** PvP → Historial (shown while no room is open). */
  onHistory?: () => void;
  /** Casual / Ranked switch (shown only when ranked is available to this account). */
  queueKind?: QueueKind;
  onQueueKind?: (q: QueueKind) => void;
  /** Ranked panel shown instead of mode/map selection while queueKind is RANKED. */
  rankedSlot?: ReactNode;
  /** Custom map chosen before creating a room (Duel only). */
  customPick?: CustomPick | null;
  onCustomPick?: (pick: CustomPick | null) => void;
  /** Host, before the match: switch the room's arena (every «Listo» resets server-side). */
  onRoomMap?: (choice: { mapId: string } | { customMap: CustomPick["selector"] }) => void;
}
/** Cards owns the active deck. A server room/queue keeps its already-fixed loadout. */
export function lobbyDeckId(decks: readonly ChampionDeckSummary[], roomDeck?: string, queueDeck?: string | null) {
  return roomDeck ?? queueDeck ?? decks.find(d => d.isDefault)?.deckId;
}

const MODES = [
  {
    id: "DUEL",
    name: "Duelo",
    icon: "melee",
    tagline: "Dos campeones. Un vencedor.",
    description: "Derrota al campeón rival.",
    goal: "Victoria por combate",
  },
  {
    id: "DOMINION",
    name: "Dominio Arcano",
    icon: "arcane",
    tagline: "Conquista el campo.",
    description: "Controla tres nodos. Alcanza 8 puntos o derrota al rival.",
    goal: "Control de objetivos",
  },
] as const;

function MapPreview({ map, mode }: { map: PvpMapDefinition; mode: PvpMode }) {
  const layout = mapScenario(map, mode).layout;
  return (
    <div
      className="lobby-map-grid"
      role="img"
      aria-label={`Vista previa: ${map.name}`}
      style={{ gridTemplateColumns: `repeat(${layout[0]!.length}, 1fr)` }}
    >
      {layout.flatMap((row, y) =>
        row
          .split("")
          .map((tile, x) => (
            <i
              key={`${x}-${y}`}
              data-tile={tile}
              data-node={
                mode === "DOMINION" &&
                map.objectiveNodes.some((p) => p.x === x && p.y === y)
                  ? "true"
                  : undefined
              }
            />
          )),
      )}
    </div>
  );
}
function TerrainTags({ map }: { map: PvpMapDefinition }) {
  const tiles = map.layout.join("");
  const tags = [
    ["C", "Cobertura"],
    ["H", "Peligro"],
    ["A", "Arcano"],
    ["#", "Vacío"],
  ];
  return (
    <span className="lobby-tags">
      {tags
        .filter(([tile]) => tiles.includes(tile!))
        .map(([tile, label]) => (
          <span key={tile} data-terrain={tile}>
            {label}
          </span>
        ))}
      {!tags.some(([tile]) => tiles.includes(tile!)) && (
        <span>Terreno neutral</span>
      )}
    </span>
  );
}

export function PvpLobby(props: Props) {
  const {
    mobile = false,
    room,
    hero,
    mode,
    mapId,
    code,
    busy,
    network,
    error,
    onHero,
    onMode,
    onMap,
    onCode,
    onAction,
    onExit,
    onHistory,
    queueKind = "CASUAL",
    onQueueKind,
    rankedSlot,
    decks,
    deckId,
    onCards,
    loadoutLocked = false,
    customPick = null,
    onCustomPick,
    onRoomMap,
  } = props;
  const [changingMap, setChangingMap] = useState(false);
  const avatarState = useAvatarStore();
  const session = loadSession();
  useEffect(() => {
    void useAvatarStore
      .getState()
      .load(
        session?.username ? `account:${session.username}` : "guest",
        session?.token ?? null,
      );
  }, [session?.username, session?.token]);
  const rankedSetup = !room && queueKind === "RANKED" && !!rankedSlot;
  const rankedRoom = room?.ranked ?? null;
  const profile = useBattleStore((s) => s.profile);
  const [choosing, setChoosing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const changeButton = useRef<HTMLButtonElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [room?.code]);
  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );
  function closeChooser() {
    setChoosing(false);
    changeButton.current?.focus();
  }
  const warriorReleased = useBattleStore(warriorReleasedIn);
  const activeMode = room?.mode ?? mode;
  const map = room
    ? roomPvpMap(room.mapId, activeMode, room.customMap)
    : customPick && activeMode === "DUEL"
      ? { ...customPvpMap(customPick.map, "map_PREVIEWPREVIEWPREV", customPick.revision), name: customPick.name }
      : pvpMap(mapId, activeMode);
  const selectedMode = MODES.find((m) => m.id === activeMode)!;
  const local = room?.members[room.seat];
  const equippedFrame=useCosmeticView().equipped.PROFILE_FRAME;
  const rival = room?.members[1 - room.seat];
  const localHero = local?.heroId ?? hero;
  const heroDecks = heroProfile(profile, localHero, DEFAULT_CONTENT);
  const deck =
    heroDecks.decks.find((d) => d.id === deckId) ?? activeDeck(heroDecks);
  const selectedDeck = decks?.find(d => d.deckId === deckId);
  const deckCards = selectedDeck?.cardCount ?? deckSize(deck.cards);
  const deckValid = deckCards === DECK_RULES.requiredSize && (decks ? !!selectedDeck?.valid : true);
  function activeDeckInfo(className: string) {
    return <div className={`${className} pvp-active-deck`} aria-label="Mazo activo">
      <span>Mazo activo: {selectedDeck?.name ?? (decks ? 'No disponible' : deck.name)} · {selectedDeck?.cardCount ?? deckCards}/{selectedDeck?.maxCards ?? DECK_RULES.requiredSize}</span>
      {!deckValid && <>
        <small role="status">{deckCards<DECK_RULES.requiredSize?`Faltan ${DECK_RULES.requiredSize-deckCards} cartas. `:deckCards>DECK_RULES.requiredSize?`Sobran ${deckCards-DECK_RULES.requiredSize} cartas. `:''}El mazo activo no es válido para este campeón. Configúralo en Cartas antes de jugar.</small>
        <button type="button" disabled={!onCards || loadoutLocked || !!room} onClick={onCards}>Configurar en Cartas</button>
        {!!room && <small>Sal de la sala para configurar tu mazo.</small>}
      </>}
      {loadoutLocked && <small>Mazo fijado para esta búsqueda o sala.</small>}
    </div>;
  }
  const restriction = pvpChampionRestriction(localHero);
  const isReady = !!local?.ready;
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(room!.code);
      setCopyFailed(false);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopyFailed(true);
      setCopied(false);
    }
  }
  function player(
    member: LobbyRoom["members"][number] | undefined,
    own: boolean,
  ) {
    const id = own ? localHero : member?.heroId;
    if (own && mobile && rankedSetup)
      return (
        <article className="r21-champion" aria-label="Campeón y mazo Ranked">
          <div className="r21-champion-copy">
            <span className="lobby-eyebrow">TU CAMPEÓN</span>
            <h2>{DEFAULT_CONTENT.heroes[localHero]?.name}</h2>
            <p>{championOf(localHero)?.role}</p>
            <OwnMasteryTitle />
          </div>
          <div className="r21-avatar-space">
            <span className="r21-champion-avatar">
              <RankedAvatar
                avatarId={avatarState.avatarId}
                frameId={local ? local.frameId : equippedFrame}
              />
            </span>
          </div>
          {activeDeckInfo("r21-deck-choice")}
          <button
            ref={changeButton}
            className="r21-change"
            type="button"
            aria-label="Cambiar campeón"
            disabled={busy || loadoutLocked}
            onClick={() => setChoosing(true)}
          >
            Cambiar campeón <span aria-hidden="true">›</span>
          </button>
        </article>
      );
    return (
      <article
        className={`lobby-combatant ${own ? "is-local" : "is-rival"} ${member?.ready ? "is-ready" : ""} ${!own && !member ? "is-waiting" : ""}`}
        key={`${own ? "local" : "rival"}-${id ?? "waiting"}`}
      >
        <span className="lobby-eyebrow">
          {own
            ? `Jugador ${room ? (room.seat === 0 ? "A" : "B") : "A"} · Tú`
            : `Jugador ${room?.seat === 1 ? "A" : "B"} · Rival`}
        </span>
        <div className="lobby-portrait">
          {(rankedSetup || rankedRoom) && id ? (
            <RankedAvatar
              avatarId={
                own
                  ? (member?.avatarId ?? avatarState.avatarId)
                  : member?.avatarId
              }
              frameId={own && !room ? equippedFrame : member?.frameId}
            />
          ) : id ? (
            <ProfileFrame frameId={own && !room ? equippedFrame : member?.frameId}>
              <img src={championPortrait(id)} alt="" draggable={false} />
            </ProfileFrame>
          ) : (
            <GameIcon name="wait" />
          )}
        </div>
        <div className="lobby-combatant-info">
          <h2>{id ? DEFAULT_CONTENT.heroes[id]?.name : "Esperando rival"}</h2>
          <p className="lobby-player-name">
            <RankedCrest crestId={member?.crestId} />
            {own
              ? (local?.name ?? loadSession()?.username)
              : (member?.name ??
                (rankedSetup
                  ? "Rival de la cola clasificatoria"
                  : "Comparte el código de tu sala"))}
          </p>
          {own ? (
            local ? (
              <MasteryTitleLabel titleId={local.titleId} />
            ) : (
              <OwnMasteryTitle />
            )
          ) : (
            <MasteryTitleLabel titleId={member?.titleId} />
          )}
          {!own && (member ? (
            <p className="lobby-role">{championOf(member.heroId)?.role}</p>
          ) : (
            <p className="lobby-role">Un lugar en la arena te espera.</p>
          ))}
          <div className="lobby-player-status" aria-live="polite">
            {room ? (
              <>
                <span
                  className={`lobby-status-dot ${member?.connected ? "is-connected" : ""}`}
                />
                <span>
                  {member?.kind === "BOT"
                    ? "Rival IA"
                    : member
                      ? member.connected
                        ? "Conectado"
                        : "Desconectado"
                      : "Esperando"}
                </span>
                <b className={member?.ready ? "ready-mark" : ""}>
                  {member?.ready ? "✓ Listo" : member ? "Preparando" : ""}
                </b>
              </>
            ) : (
              <span>
                {own
                  ? championOf(id!)?.role
                  : rankedSetup
                    ? "Clasificatoria · 1 vs 1"
                    : "Sala privada · 1 vs 1"}
              </span>
            )}
          </div>
          {own && !rankedRoom && (
            <button
              ref={changeButton}
              className="lobby-change"
              disabled={busy || loadoutLocked}
              onClick={() => setChoosing(true)}
            >
              Cambiar campeón
            </button>
          )}
        </div>
        {own && activeDeckInfo("pvp-deck-choice")}
      </article>
    );
  }
  const lobbyFooter = (
    <footer className="lobby-footer" hidden={rankedSetup}>
      {rankedSetup ? null : !room ? (
        <>
          <div className="lobby-create">
            <button
              className="lobby-primary"
              disabled={busy || !!restriction || !deckValid}
              onClick={() => onAction("create")}
            >
              <GameIcon name="melee" />
              Crear partida privada
            </button>
            <small>Tu campeón y mazo activo entran a la arena.</small>
          </div>
          <span className="lobby-or">o</span>
          <form
            className="lobby-join"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && deckValid && code.length === 8) onAction("join");
            }}
          >
            <label htmlFor="lobby-room-code">Unirse por código</label>
            <div>
              <input
                id="lobby-room-code"
                aria-label="Código de sala"
                placeholder="XXXXXXXX"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                value={code}
                maxLength={8}
                onChange={(e) => onCode(e.target.value.toUpperCase())}
              />
              <button
                disabled={busy || !deckValid || code.length !== 8}
                type="submit"
              >
                Unirse con código
              </button>
            </div>
          </form>
        </>
      ) : (
        <>
          <div className="lobby-ready-copy" role="status">
            <b>
              {isReady
                ? rival?.ready
                  ? "Ambos listos. Entrando a la arena…"
                  : "Estás listo para combatir"
                : rival
                  ? "Tu rival está en la arena"
                  : "Tu sala está preparada"}
            </b>
            <small>
              {isReady
                ? "La batalla comienza cuando ambos estén listos."
                : rival
                  ? "Confirma tu campeón y pulsa Estoy listo."
                  : "Cuando entre tu rival, podrás confirmar el enfrentamiento."}
            </small>
          </div>
          <button
            className="lobby-primary"
            aria-pressed={isReady}
            disabled={
              busy ||
              !deckValid ||
              !!restriction ||
              network !== "Conectado" ||
              !rival?.connected ||
              isReady
            }
            onClick={() => onAction("ready")}
          >
            <GameIcon name={isReady ? "shield" : "melee"} />
            {isReady ? "✓ Listo para combatir" : "Estoy listo"}
          </button>
        </>
      )}
    </footer>
  );
  return (
    <main
      className={`pvp-lobby ${rankedSetup || rankedRoom ? "is-ranked" : ""} ${room ? "has-room" : "is-setup"} ${mobile && rankedSetup ? "ranked-mobile-21" : ""}`}
      style={
        {
          "--lobby-backdrop": `url(${ENVIRONMENT_PAINTINGS.duel})`,
        } as CSSProperties
      }
    >
      <div className="lobby-shell">
        <header className="lobby-header">
          <button className="lobby-back" onClick={onExit}>
            <span aria-hidden="true">‹</span> Menú
          </button>
          <div>
            <span className="lobby-eyebrow">
              RPG-GO TACTICS ·{" "}
              {rankedRoom
                ? "PARTIDA CLASIFICATORIA"
                : rankedSetup
                  ? "CLASIFICATORIA"
                  : "ARENA PRIVADA"}
            </span>
            <h1>
              {room
                ? "La arena os espera"
                : mobile && rankedSetup
                  ? "Ranked"
                  : "Elige tu batalla"}
            </h1>
          </div>
          <span className="lobby-network" role="status">
            <i data-connected={network === "Conectado"} />
            {busy
              ? "Preparando…"
              : network === "Sin sala"
                ? rankedSetup
                  ? "Clasificatoria"
                  : "Partida privada"
                : network}
          </span>
          {!room && rankedSlot && onQueueKind && (
            <QueueTabs
              value={queueKind}
              onChange={onQueueKind}
              disabled={busy}
            />
          )}
          {!room && onHistory && (
            <button className="lobby-history" onClick={onHistory}>
              Historial
            </button>
          )}
        </header>
        <div className="lobby-content" ref={content}>
          {mobile && rankedSetup ? (
            <section
              className="r21-ranked-card"
              aria-label="Campeón y clasificación Ranked"
            >
              {player(local, true)}
              {rankedSlot}
            </section>
          ) : (
            <section
              className="lobby-versus"
              aria-label="Jugadores de la partida"
            >
              {player(local, true)}
              <div className="lobby-vs" aria-hidden="true">
                <span>VS</span>
                <i>◇</i>
              </div>
              {player(rival, false)}
            </section>
          )}
          {mobile && !room && !rankedSetup && lobbyFooter}

          {rankedSetup ? (
            mobile ? null : (
              rankedSlot
            )
          ) : !room ? (
            <div className="lobby-selection">
              <section
                className="lobby-modes"
                aria-labelledby="lobby-mode-title"
              >
                <h2 id="lobby-mode-title" className="lobby-section-title">
                  01 <span>Modo de batalla</span>
                </h2>
                <div className="lobby-mode-grid">
                  {MODES.map((m) => (
                    <button
                      key={m.id}
                      className="lobby-mode-card"
                      aria-label={m.name}
                      aria-pressed={mode === m.id}
                      disabled={busy}
                      onClick={() => onMode(m.id)}
                    >
                      <GameIcon name={m.icon} />
                      <span>
                        <b>{m.name}</b>
                        <small>{m.tagline}</small>
                        <em>{m.description}</em>
                      </span>
                      <i className="lobby-selection-mark" aria-hidden="true">
                        {mode === m.id ? "◆" : "◇"}
                      </i>
                    </button>
                  ))}
                </div>
              </section>
              <TeamEntryCard disabled={busy} />
              <section className="lobby-maps" aria-labelledby="lobby-map-title">
                <h2 id="lobby-map-title" className="lobby-section-title">
                  02 <span>Campo de batalla</span>
                  <small>{selectedMode.goal}</small>
                </h2>
                <div className="lobby-map-cards">
                  {PVP_MAPS.filter((m) => m.allowedModes.includes(mode)).map(
                    (m) => (
                      <button
                        className="lobby-map-card"
                        key={m.id}
                        aria-label={`Mapa: ${m.name}`}
                        aria-pressed={!customPick && mapId === m.id}
                        disabled={busy}
                        onClick={() => { onCustomPick?.(null); onMap(m.id); }}
                      >
                        <MapPreview map={m} mode={mode} />
                        <b>{m.name}</b>
                        <TerrainTags map={m} />
                        <span
                          className="lobby-selection-mark"
                          aria-hidden="true"
                        >
                          {!customPick && mapId === m.id ? "◆" : "◇"}
                        </span>
                      </button>
                    ),
                  )}
                </div>
                {mode === "DUEL" && onCustomPick && (
                  <CustomMapPicker selected={pickKey(customPick)} disabled={busy} onPick={onCustomPick} />
                )}
                <p className="lobby-map-description" aria-live="polite">
                  {map.description}
                </p>
              </section>
            </div>
          ) : (
            <section
              className="lobby-room-details"
              aria-label="Configuración de sala"
            >
              <div className="lobby-room-map">
                <MapPreview map={map} mode={activeMode} />
                <div>
                  <span className="lobby-eyebrow">Campo de batalla</span>
                  <h3>{map.name}{room.customMap && <span className="lobby-custom-badge">Personalizado · rev. {room.customMap.revision}</span>}</h3>
                  <TerrainTags map={map} />
                  {room.customMap && <small className="lobby-custom-empty">Al pulsar Listo aceptas esta revisión exacta. Sin recompensas ni progreso.</small>}
                  {room.seat === 0 && !rankedRoom && !room.members.some((m) => m.kind === "BOT") && activeMode === "DUEL" && onRoomMap && (
                    <button className="lobby-room-map-change" disabled={busy} onClick={() => setChangingMap((v) => !v)} aria-expanded={changingMap}>
                      {changingMap ? "Cerrar" : "Cambiar mapa"}
                    </button>
                  )}
                </div>
              </div>
              {changingMap && room.seat === 0 && onRoomMap && (
                <div className="lobby-room-map-panel">
                  <div className="lobby-map-cards">
                    {PVP_MAPS.filter((m) => m.allowedModes.includes("DUEL")).map((m) => (
                      <button key={m.id} className="lobby-map-card" aria-label={`Mapa: ${m.name}`} aria-pressed={room.mapId === m.id} disabled={busy}
                        onClick={() => { setChangingMap(false); onRoomMap({ mapId: m.id }); }}>
                        <MapPreview map={m} mode="DUEL" />
                        <b>{m.name}</b>
                      </button>
                    ))}
                  </div>
                  <CustomMapPicker selected={null} disabled={busy} onPick={(p) => { setChangingMap(false); onRoomMap({ customMap: p.selector }); }} />
                </div>
              )}
              <div className="lobby-room-mode">
                <GameIcon name={selectedMode.icon} />
                <div>
                  <h2>{selectedMode.name}</h2>
                  <p>{selectedMode.description}</p>
                </div>
              </div>
              {rankedRoom && !room?.members.some((m) => m.kind === "BOT") && (
                <RankedIntro
                  ranked={rankedRoom}
                  seat={room.seat}
                  names={[
                    room.members[0]?.name ?? "",
                    room.members[1]?.name ?? "",
                  ]}
                  avatars={[
                    room.members[0]?.avatarId,
                    room.members[1]?.avatarId,
                  ]}
                  champions={[room.members[0]?.heroId, room.members[1]?.heroId]}
                  titles={[room.members[0]?.titleId, room.members[1]?.titleId]}
                  crests={[room.members[0]?.crestId, room.members[1]?.crestId]}
                />
              )}
              {!rankedRoom && (
                <div className="lobby-invite">
                  <span className="lobby-eyebrow">Código de sala</span>
                  <strong
                    className="pvp-code"
                    aria-label={`Código de sala: ${room.code}`}
                  >
                    {room.code}
                  </strong>
                  <button onClick={() => void copyCode()}>
                    {copied ? "✓ Copiado" : "Copiar código"}
                  </button>
                  <span role="status">
                    {copyFailed
                      ? "No se pudo copiar. Selecciona el código para copiarlo."
                      : copied
                        ? "Código copiado. Compártelo con tu rival."
                        : "Comparte el código para invitar a tu rival."}
                  </span>
                </div>
              )}
            </section>
          )}
        </div>
        {(!mobile || !!room || rankedSetup) && lobbyFooter}
        {error && (
          <p className="lobby-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {restriction && (
        <p className="lobby-error" role="status">
          {restriction}. Elige otro campeón para jugar en la arena.
        </p>
      )}
      {choosing && (
        <CampaignChampionSelector
          entries={championsIn(DEFAULT_CONTENT, (id) =>
            championReleased(id, warriorReleased),
          )
            .filter(
              (c) =>
                c.availability === "AVAILABLE" &&
                championUsableIn(useBattleStore.getState(), c.heroId),
            )
            .map((c) => ({
              id: c.heroId,
              name: DEFAULT_CONTENT.heroes[c.heroId]!.name,
              portrait: championPortrait(c.heroId) ?? "",
              completed: 0,
              total: 0,
              reason: pvpChampionRestriction(c.heroId),
            }))}
          selectedId={localHero}
          actName="Arena privada · mazo activo guardado"
          contextLabel="PVP"
          subtitle="Confirma tu campeón y el mazo guardado"
          onClose={closeChooser}
          onSelect={(id) => {
            if (!busy) {
              onHero(id);
              closeChooser();
            }
          }}
        />
      )}
    </main>
  );
}
