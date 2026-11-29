import { useEffect, useState } from 'react';
import type { CustomMapBody } from '../../game/maps/custom-map';
import { mapsApi, mapsCloudAvailable } from './mapsApi';
import '../../styles/lobby-custom-maps.css';

/** A custom map chosen for a private 1v1 room: the server re-resolves this exact revision. */
/** Arcane Team Battles: a READY map is 2v2-compatible with exactly two spawns per team. */
export const teamReady = (map: Pick<CustomMapBody, 'spawns'>) => map.spawns.A.length === 2 && map.spawns.B.length === 2;
export interface CustomPick {
  selector: { mapId: string; revision: number } | { code: string; revision: number };
  name: string;
  revision: number;
  map: CustomMapBody;
}
export const pickKey = (p: CustomPick | null) =>
  p ? `${'mapId' in p.selector ? p.selector.mapId : p.selector.code}@${p.revision}` : null;

/** Lobby miniature with the lobby's own tile language (extra tiles styled in lobby-custom-maps.css). */
export function LobbyMapGrid({ layout, label }: { layout: readonly string[]; label: string }) {
  return (
    <div className="lobby-map-grid" role="img" aria-label={`Vista previa: ${label}`} style={{ gridTemplateColumns: `repeat(${layout[0]?.length ?? 1}, 1fr)` }}>
      {layout.flatMap((row, y) => [...row].map((tile, x) => <i key={`${x}-${y}`} data-tile={tile} />))}
    </div>
  );
}

/** «Mis mapas» (READY only) + «Código compartido». 1v1 Duel, or (`team`) 2v2 maps with four spawns. */
export function CustomMapPicker({ selected, disabled, onPick, team = false }: { selected: string | null; disabled?: boolean; onPick(pick: CustomPick): void; team?: boolean }) {
  const cloud = mapsCloudAvailable();
  const [mine, setMine] = useState<CustomPick[] | null>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [found, setFound] = useState<CustomPick | null>(null);
  useEffect(() => {
    if (!cloud) return;
    let alive = true;
    void mapsApi.list().then((r) => {
      if (!alive) return;
      if (!r.ok) return setMessage(r.error.message);
      setMine(r.data.maps.filter((m) => m.status === 'READY' && (!team || teamReady(m.map))).map((m) => ({ selector: { mapId: m.id, revision: m.revision }, name: m.map.name, revision: m.revision, map: m.map })));
    });
    return () => {
      alive = false;
    };
  }, [cloud, team]);
  const lookup = async () => {
    setMessage(null);
    setFound(null);
    const r = await mapsApi.shared(code);
    if (!r.ok) return setMessage(r.error.message);
    const s = r.data.shared;
    const pick: CustomPick = { selector: { code: s.code, revision: s.revision }, name: s.map.name, revision: s.revision, map: s.map };
    if (team && !teamReady(s.map)) return setMessage('Ese mapa no tiene dos posiciones iniciales por equipo: no admite 2v2.');
    setFound(pick);
    onPick(pick);
  };
  if (!cloud) return null;
  const card = (p: CustomPick, origin: string) => (
    <button key={pickKey(p)} type="button" className="lobby-map-card lobby-custom-card" aria-label={`Mapa personalizado: ${p.name}`} aria-pressed={selected === pickKey(p)} disabled={disabled} onClick={() => onPick(p)}>
      <LobbyMapGrid layout={p.map.layout} label={p.name} />
      <b>{p.name}</b>
      <span className="lobby-tags"><span>{origin} · rev. {p.revision}</span></span>
      <span className="lobby-selection-mark" aria-hidden="true">{selected === pickKey(p) ? '◆' : '◇'}</span>
    </button>
  );
  return (
    <div className="lobby-custom-maps">
      <h3 className="lobby-custom-title">Mapas personalizados <small>{team ? 'Compatibles con 2v2 (2 posiciones por equipo) · sin recompensas' : 'Solo duelo 1v1 · sin recompensas ni progreso'}</small></h3>
      <div className="lobby-map-cards">
        {mine?.map((p) => card(p, 'Mío'))}
        {found && card(found, 'Código')}
        {mine?.length === 0 && !found && <p className="lobby-custom-empty">{team ? 'No tienes mapas compatibles con 2v2. En la Forja, coloca dos posiciones por equipo.' : 'No tienes mapas jugables. Créalos en la Forja de Mapas.'}</p>}
      </div>
      <form className="lobby-custom-code" onSubmit={(e) => { e.preventDefault(); void lookup(); }}>
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))} placeholder="Código de mapa" aria-label="Código de mapa compartido" autoComplete="off" spellCheck={false} disabled={disabled} />
        <button type="submit" disabled={disabled || code.length !== 10}>Usar código</button>
      </form>
      {message && <p className="lobby-error" role="alert">{message}</p>}
    </div>
  );
}
