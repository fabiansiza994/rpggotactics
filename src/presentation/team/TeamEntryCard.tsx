import { useEffect, useState } from 'react';
import { GameIcon } from '../react/components/GameIcon';
import { navigatePlay } from '../play/navigation';
import { teamApi } from './teamApi';

/** PvP lobby entry for 2v2: shown only when the server opens 2v2 admissions for this account. */
export function TeamEntryCard({ disabled }: { disabled?: boolean }) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let live = true;
    void teamApi<{ available?: boolean }>('active').then((r) => { if (live) setAvailable(r.available !== false); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!available) return null;
  return (
    <button type="button" className="lobby-mode-card lobby-team-entry" disabled={disabled} onClick={() => navigatePlay('team')}>
      <GameIcon name="shield" />
      <span>
        <b>Batalla por Equipos — 2v2</b>
        <small>Cuatro jugadores, dos equipos.</small>
        <em>Sala privada con amigos · cadenas de Sello · sin recompensas.</em>
      </span>
      <i className="lobby-selection-mark" aria-hidden="true">→</i>
    </button>
  );
}
