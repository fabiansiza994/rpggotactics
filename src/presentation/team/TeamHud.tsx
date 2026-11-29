import { useState } from 'react';
import type { GameEngine, GameState } from '../../game';
import type { TeamView } from '../../game/team/team-battle';
import { CardView } from '../react/components/CardView';
import type { TeamSeatSnapshot } from './teamApi';

type TeamGame = GameState & { team: TeamView };
const STATUS_LABEL: Record<string, string> = { DEFEATED: 'Derrotado', ABANDONED: 'Abandonó', DECKED_OUT: 'Sin mazo', DISCONNECTED: 'Desconexión agotada' };
const TEAM_NAME = ['Equipo A', 'Equipo B'] as const;

/**
 * Compact four-participant strip: own champion, teammate and both enemies with HP, shield,
 * connection and elimination. Allies/enemies are told apart by a sigil and a text label, never
 * by colour alone.
 */
export function TeamParticipants({ game, seats, engine }: { game: TeamGame; seats: TeamSeatSnapshot[]; engine: GameEngine }) {
  const t = game.team;
  const order = [t.seat, t.allySeat, ...t.order.filter((s) => s % 2 !== t.seat % 2)];
  return (
    <ol className="team-participants" aria-label="Participantes de la batalla">
      {order.map((seat) => {
        const info = t.seats[seat]!, member = seats[seat];
        const unit = game.units.find((u) => u.id === info.heroId);
        const hero = engine.content.heroes[unit?.defId ?? (member && !member.empty ? member.heroId : '')];
        const relation = seat === t.seat ? 'self' : seat === t.allySeat ? 'ally' : 'enemy';
        const out = info.status !== 'ACTIVE';
        return (
          <li key={seat} className="team-participant" data-relation={relation} data-active={t.active === seat || undefined} data-out={out || undefined} data-team={info.team}>
            <span className="team-sigil" aria-hidden="true">{relation === 'enemy' ? '✕' : relation === 'ally' ? '◆' : '★'}</span>
            <span className="team-who">
              <b>{member && !member.empty ? member.name : '—'}</b>
              <small>{info.label} · {relation === 'self' ? 'Tú' : relation === 'ally' ? 'Aliado' : 'Rival'} · {hero?.name ?? ''}</small>
            </span>
            {out ? (
              <em className="team-out">{STATUS_LABEL[info.status]}</em>
            ) : (
              <span className="team-vitals" aria-label={`${unit?.hp ?? 0} de ${unit?.maxHp ?? 0} PV`}>
                <i className="team-hp" style={{ ['--hp' as string]: `${Math.max(0, Math.min(100, ((unit?.hp ?? 0) / Math.max(1, unit?.maxHp ?? 1)) * 100))}%` }} />
                <span>{unit?.hp ?? 0}/{unit?.maxHp ?? 0}{unit?.shield ? ` · 🛡${unit.shield}` : ''}</span>
                <span className="team-meta">⚡{info.energy} · 🂠{info.handCount}</span>
              </span>
            )}
            {member && !member.empty && !member.connected && !out && <span className="team-offline" role="status">Desconectado</span>}
            {t.active === seat && !out && <span className="team-turn-mark">Turno</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** A1 → B1 → A2 → B2 with the active seat highlighted and eliminated seats struck through. */
export function TeamTurnOrder({ game }: { game: TeamGame }) {
  const t = game.team;
  const chain = t.chain;
  const label = game.outcome ? 'Batalla terminada'
    : chain ? (chain.canRespond ? 'Ventana de respuesta: puedes responder' : chain.priorityTeam === t.seat % 2 ? 'Ventana de respuesta de tu equipo' : 'Ventana de respuesta rival')
    : t.active === t.seat ? 'Tu turno' : t.active === t.allySeat ? 'Turno aliado' : 'Turno enemigo';
  return (
    <div className="team-turns" data-phase={chain ? 'chain' : t.active === t.seat ? 'own' : t.active === t.allySeat ? 'ally' : 'enemy'}>
      <b role="status">{label}</b>
      <ol aria-label="Orden de turnos">
        {t.order.map((seat, i) => (
          <li key={seat} data-active={t.active === seat || undefined} data-out={t.seats[seat]!.status !== 'ACTIVE' || undefined} data-relation={seat === t.seat ? 'self' : seat === t.allySeat ? 'ally' : 'enemy'}>
            {t.seats[seat]!.label}{i < 3 && <span aria-hidden="true"> →</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Read-only teammate hand: inspect cards and texts; nothing here can play, discard or trade them. */
export function AllyHand({ game, engine }: { game: TeamGame; engine: GameEngine }) {
  const [open, setOpen] = useState(false);
  const [inspect, setInspect] = useState<string | null>(null);
  const t = game.team, ally = t.seats[t.allySeat]!;
  const cards = t.allyHand;
  if (ally.status !== 'ACTIVE') return <section className="team-ally-hand" aria-label="Aliado fuera de combate"><span className="team-ally-toggle">◆ {ally.label} ya no participa · continúas solo</span></section>;
  const chosen = cards.find((c) => c.uid === inspect);
  const def = chosen ? engine.content.cards[chosen.cardId] : undefined;
  return (
    <section className="team-ally-hand" data-open={open || undefined} aria-label="Mano de tu aliado (solo consulta)">
      <button type="button" className="team-ally-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        ◆ Mano aliada · {ally.label} <small>{cards.length} cartas · solo lectura</small>
      </button>
      {open && (
        <div className="team-ally-cards">
          {cards.map((c) => {
            const d = engine.content.cards[c.cardId];
            return d ? (
              <button type="button" key={c.uid} className="team-ally-card" aria-pressed={inspect === c.uid} onClick={() => setInspect(inspect === c.uid ? null : c.uid)} title={d.rulesText}>
                <b>{d.cost}</b> {d.name}
              </button>
            ) : null;
          })}
          {!cards.length && <p>Tu aliado no tiene cartas en la mano.</p>}
          {def && (
            <div className="team-ally-detail" role="note">
              <CardView def={def} hotkey={0} selected={false} playable={false} disabled suppressTooltip onClick={() => {}} />
              <p>{def.rulesText}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** The Arcane Chain: original card, numbered links, owner + team, target link, live timer. */
export function ChainPanel({ game, engine, clock, lastResolution }: { game: TeamGame; engine: GameEngine; clock: number; lastResolution: { link: number; outcome: string }[] | null }) {
  const chain = game.team.chain;
  const [inspect, setInspect] = useState<number | null>(null);
  if (!chain && !lastResolution?.length) return null;
  const seats = game.team.seats;
  const remaining = chain ? Math.max(0, Math.ceil((chain.deadline - clock) / 1000)) : 0;
  const card = chain && inspect !== null ? chain.links[inspect]?.card : undefined;
  return (
    <aside className="team-chain" aria-label="Cadena arcana" data-state={chain ? 'open' : 'resolved'}>
      <header>
        <b>Cadena arcana</b>
        {chain ? <span className="team-chain-timer" role="timer" aria-label={`${remaining} segundos`}>{remaining}s · prioridad {TEAM_NAME[chain.priorityTeam]}</span> : <span>Resuelta (inversa)</span>}
      </header>
      {chain ? (
        <ol>
          {chain.links.map((l) => (
            <li key={l.index} data-team={l.team} data-relation={l.seat === game.team.seat ? 'self' : l.seat === game.team.allySeat ? 'ally' : 'enemy'}>
              <button type="button" onClick={() => setInspect(inspect === l.index ? null : l.index)} aria-pressed={inspect === l.index}>
                <span className="team-chain-index">{l.index + 1}</span>
                <span>
                  <b>{engine.content.cards[l.cardId]?.name ?? l.card.name}</b>
                  <small>{seats[l.seat]!.label} · {TEAM_NAME[l.team]}{l.negates !== undefined ? ` · niega el eslabón ${l.negates + 1}` : ''}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <ol>
          {lastResolution!.map((r) => (
            <li key={r.link} data-outcome={r.outcome}>
              <span className="team-chain-index">{r.link + 1}</span> {r.outcome === 'RESOLVED' ? 'Resuelto' : r.outcome === 'NEGATED' ? 'Negado' : 'Sin efecto'}
            </li>
          ))}
        </ol>
      )}
      {card && <p className="team-chain-card" role="note"><b>{card.name}</b> · {card.rulesText}</p>}
      {chain && !chain.canRespond && <p className="team-chain-wait">{chain.priorityTeam === game.team.seat % 2 ? 'Tu equipo decide si responde…' : 'El equipo rival decide si responde…'}</p>}
    </aside>
  );
}

/** Pick which enemy a rival-zone card affects; cancel costs nothing (nothing was sent yet). */
export function RivalPicker({ game, engine, cardId, onPick, onCancel }: { game: TeamGame; engine: GameEngine; cardId: string; onPick(rivalId: string): void; onCancel(): void }) {
  const t = game.team;
  const enemies = t.order.filter((s) => s % 2 !== t.seat % 2);
  return (
    <div className="team-rival-picker" role="dialog" aria-label="Elige el rival">
      <p><b>{engine.content.cards[cardId]?.name}</b>: elige a qué rival afecta.</p>
      <div>
        {enemies.map((seat) => {
          const s = t.seats[seat]!, legal = s.status === 'ACTIVE';
          return (
            <button key={seat} type="button" disabled={!legal} onClick={() => onPick(s.heroId)}>
              ✕ {s.label} · {engine.content.heroes[game.units.find((u) => u.id === s.heroId)?.defId ?? '']?.name ?? STATUS_LABEL[s.status]}
              <small>{legal ? `${s.handCount} en mano · ${s.deckCount} en mazo` : 'No es un objetivo legal'}</small>
            </button>
          );
        })}
      </div>
      <button type="button" className="team-rival-cancel" onClick={onCancel}>Cancelar</button>
    </div>
  );
}

/** Phone layout: the battle shell hides the desktop rails, so a slim team bar keeps the essentials. */
export function TeamMobileBar({ game }: { game: TeamGame }) {
  const t = game.team;
  return (
    <div className="team-mobile-bar" aria-label="Equipos y turno">
      <TeamTurnOrder game={game} />
      <ol className="team-mobile-seats">
        {[t.seat, t.allySeat, ...t.order.filter((s) => s % 2 !== t.seat % 2)].map((seat) => {
          const info = t.seats[seat]!, unit = game.units.find((u) => u.id === info.heroId);
          const relation = seat === t.seat ? 'self' : seat === t.allySeat ? 'ally' : 'enemy';
          return (
            <li key={seat} data-relation={relation} data-active={t.active === seat || undefined} data-out={info.status !== 'ACTIVE' || undefined}>
              <span aria-hidden="true">{relation === 'enemy' ? '✕' : relation === 'ally' ? '◆' : '★'}</span>{info.label} {info.status === 'ACTIVE' ? `${unit?.hp ?? 0}` : '—'}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
