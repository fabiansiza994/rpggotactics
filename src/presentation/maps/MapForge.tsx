import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import {
  blankCustomMap,
  customMapScenario,
  fillMap,
  MAP_AMBIENCES,
  MAP_TILES,
  MAP_TILE_CHARS,
  officialTemplate,
  paintTiles,
  placeSpawn,
  resizeMap,
  sanitizeCustomMap,
  serializeCustomMap,
  symmetricTiles,
  validateCustomMap,
  type CustomMapBody,
  type MapAmbienceId,
  type MapSymmetry,
  type MapTileChar,
} from '../../game/maps/custom-map';
import { CUSTOM_MAP_LIMITS as L } from '../../game/maps/limits';
import { PVP_MAPS } from '../../game/pvp/maps';
import type { Pos } from '../../game';
import { useBattleStore } from '../store/battleStore';
import { MATERIAL_PAINTINGS } from '../assets/paintedAssets';
import { draftDirty, useForgeStore } from './forgeStore';
import { mapsApi, mapsCloudAvailable, type OwnMap, type SharedMap } from './mapsApi';
import '../../styles/map-forge.css';

// Loaded from the battle chunk that already holds BattleCanvas: no extra renderer chunk.
const MapPreview = lazy(() => import('../react/screens/BattleScreen').then((m) => ({ default: m.MapPreview })));


const TILE_GROUPS = [
  { id: 'TERRAIN', label: 'Terrenos' },
  { id: 'GAP', label: 'Huecos' },
  { id: 'OBSTACLE', label: 'Obstáculos' },
] as const;
const TILE_HINT: Record<MapTileChar, string> = {
  '.': 'Suelo transitable.',
  C: 'Reduce en 1 el daño a distancia recibido.',
  A: '+1 de energía al empezar el turno encima.',
  H: 'Inflige 1 de daño al terminar el turno encima.',
  L: 'Inflige 2 de daño; no se puede limpiar.',
  S: 'Transitable; bloquea la línea de visión.',
  '#': 'Fuera del tablero; los proyectiles lo cruzan.',
  X: 'Abismo infranqueable.',
  P: 'Bloquea movimiento y línea de visión.',
  R: 'Bloquea el movimiento, no la visión.',
};
const SYMMETRY_LABEL: Record<MapSymmetry, string> = { NONE: 'Libre', POINT: 'Central', MIRROR: 'Espejo' };
const STATUS_LABEL = { READY: 'Jugable', DRAFT: 'Borrador' } as const;
const tileClass = (ch: string) => `forge-tile forge-t-${MAP_TILES[ch as MapTileChar]?.terrain.toLowerCase() ?? 'normal'}${'obstacleId' in (MAP_TILES[ch as MapTileChar] ?? {}) ? ' is-obstacle' : ''}`;

function Swatch({ ch }: { ch: MapTileChar }) {
  const tile = MAP_TILES[ch];
  const art = 'obstacleId' in tile ? MATERIAL_PAINTINGS[tile.obstacleId] : undefined;
  return <span className={tileClass(ch)} aria-hidden="true">{art && <img src={art} alt="" />}</span>;
}

/** Miniature of a layout (no renderer): tiles + spawn pins. */
export function MapThumb({ body }: { body: CustomMapBody }) {
  const spawn = (x: number, y: number) =>
    body.spawns.A.some((p) => p.x === x && p.y === y) ? 'A' : body.spawns.B.some((p) => p.x === x && p.y === y) ? 'B' : null;
  return (
    <div className="forge-thumb" style={{ gridTemplateColumns: `repeat(${body.size.columns},1fr)` }} aria-hidden="true">
      {body.layout.flatMap((row, y) => [...row].map((ch, x) => {
        const team = spawn(x, y);
        return <i key={`${x},${y}`} className={tileClass(ch)} data-spawn={team ?? undefined} />;
      }))}
    </div>
  );
}

export function MapForge() {
  const draft = useForgeStore((s) => s.draft);
  return <section className="forge" aria-label="Forja de Mapas">{draft ? <MapEditor /> : <MapLibrary />}</section>;
}

/* ------------------------------------------ library ------------------------------------------ */

function MapLibrary() {
  const open = useForgeStore((s) => s.open);
  const cloud = mapsCloudAvailable();
  const [maps, setMaps] = useState<OwnMap[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [found, setFound] = useState<SharedMap | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const load = useCallback(() => setReload((n) => n + 1), []);
  useEffect(() => {
    if (!cloud) return;
    let alive = true;
    void mapsApi.list().then((r) => {
      if (!alive) return;
      if (r.ok) setMaps(r.data.maps);
      else setMessage(r.error.message);
    });
    return () => {
      alive = false;
    };
  }, [cloud, reload]);
  const openNew = (body: CustomMapBody) => open({ mapId: null, revision: null, shareCode: null, body, savedText: null });
  const openOwn = (m: OwnMap) => open({ mapId: m.id, revision: m.revision, shareCode: m.shareCode, body: m.map, savedText: serializeCustomMap(m.map) });
  const act = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const lookup = () =>
    act(async () => {
      setFound(null);
      const r = await mapsApi.shared(code);
      if (r.ok) setFound(r.data.shared);
      else setMessage(r.error.message);
    });
  const full = (maps?.length ?? 0) >= L.maxMapsPerAccount;
  return (
    <div className="forge-library">
      <header className="forge-hero">
        <div>
          <small>ARCANE MAP BUILDER</small>
          <h2>Diseña tus propias arenas</h2>
          <p>Diseña arenas con los terrenos del juego, pruébalas y compártelas con tus amigos mediante un código.</p>
        </div>
        <div className="forge-hero-actions">
          <button type="button" className="forge-primary" onClick={() => openNew(blankCustomMap())}>+ Crear mapa</button>
        </div>
      </header>
      {!cloud && <p className="forge-note" role="status">Inicia sesión para guardar, compartir e importar mapas. Puedes crear y probar arenas en este dispositivo.</p>}
      {message && <p className="forge-error" role="alert">{message}</p>}
      <div className="forge-library-grid">
        <section className="forge-panel" aria-labelledby="forge-mine">
          <header><h3 id="forge-mine">Mis mapas</h3>{cloud && <span className="forge-count">{maps?.length ?? 0}/{L.maxMapsPerAccount}</span>}</header>
          {cloud && maps === null && <p role="status">Cargando mapas…</p>}
          {cloud && maps?.length === 0 && <p className="forge-empty">Aún no has forjado ningún mapa. Empieza desde cero o desde una arena oficial.</p>}
          {!cloud && <p className="forge-empty">Tus mapas guardados aparecerán aquí al iniciar sesión.</p>}
          <ul className="forge-map-list">
            {maps?.map((m) => (
              <li key={m.id} className="forge-map-card" data-status={m.status}>
                <button type="button" className="forge-map-open" onClick={() => openOwn(m)} aria-label={`Editar ${m.map.name}`}>
                  <MapThumb body={m.map} />
                  <span>
                    <b>{m.map.name}</b>
                    <small>{m.map.size.columns}×{m.map.size.rows} · rev. {m.revision} · {MAP_AMBIENCES.find((a) => a.id === m.map.ambience)?.name}</small>
                    <em className="forge-status" data-status={m.status}>{STATUS_LABEL[m.status]}{m.status === 'READY' ? (m.map.spawns.A.length === 2 && m.map.spawns.B.length === 2 ? ' · 1v1 y 2v2' : ' · 1v1') : ''}</em>
                  </span>
                </button>
                <div className="forge-map-actions">
                  <button type="button" onClick={() => openOwn(m)}>Editar</button>
                  <button type="button" disabled={busy || full} onClick={() => act(async () => { const r = await mapsApi.duplicate(m.id); if (r.ok) load(); else setMessage(r.error.message); })}>Duplicar</button>
                  <button type="button" disabled={m.status !== 'READY'} title={m.status !== 'READY' ? 'Solo los mapas jugables se comparten' : undefined}
                    onClick={() => { void navigator.clipboard?.writeText(m.shareCode).catch(() => undefined); setCopied(m.id); }}>
                    {copied === m.id ? `Código ${m.shareCode}` : 'Compartir'}
                  </button>
                  {confirmDelete === m.id ? (
                    <button type="button" className="forge-danger" disabled={busy} onClick={() => act(async () => { const r = await mapsApi.remove(m.id); setConfirmDelete(null); if (r.ok) load(); else setMessage(r.error.message); })}>Confirmar</button>
                  ) : (
                    <button type="button" className="forge-quiet" onClick={() => setConfirmDelete(m.id)}>Eliminar</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
        <aside className="forge-side">
          <section className="forge-panel" aria-labelledby="forge-templates">
            <header><h3 id="forge-templates">Usar plantilla oficial</h3></header>
            <p className="forge-help">Una copia editable: la arena oficial nunca cambia.</p>
            <ul className="forge-template-list">
              {PVP_MAPS.map((m) => {
                const body = officialTemplate(m.id);
                return (
                  <li key={m.id}>
                    <button type="button" onClick={() => openNew(body)}>
                      <MapThumb body={body} />
                      <span><b>{m.name}</b><small>{m.description}</small></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="forge-panel" aria-labelledby="forge-import">
            <header><h3 id="forge-import">Importar código</h3></header>
            <form className="forge-import" onSubmit={(e) => { e.preventDefault(); void lookup(); }}>
              <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))} placeholder="Código de 10 caracteres" aria-label="Código del mapa" disabled={!cloud} autoComplete="off" spellCheck={false} />
              <button type="submit" disabled={!cloud || code.length !== 10 || busy}>Buscar</button>
            </form>
            {found && (
              <div className="forge-found">
                <MapThumb body={found.map} />
                <div>
                  <b>{found.map.name}</b>
                  <small>{found.map.size.columns}×{found.map.size.rows} · revisión {found.revision}</small>
                  {found.map.description && <p>{found.map.description}</p>}
                  <button type="button" className="forge-primary" disabled={busy || full} onClick={() => act(async () => { const r = await mapsApi.importCode(found.code); if (r.ok) { setFound(null); setCode(''); openOwn(r.data.map); } else setMessage(r.error.message); })}>Importar como copia</button>
                </div>
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------------------- editor ------------------------------------------ */

function MapEditor() {
  const { draft, past, future, tool, brush, symmetry } = useForgeStore();
  const store = useForgeStore.getState;
  const heroId = useBattleStore((s) => s.profile.selectedChampionId);
  const cloud = mapsCloudAvailable();
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const body = draft!.body;
  const structural = useMemo(() => sanitizeCustomMap(body), [body]);
  const issues = useMemo(() => (structural.ok ? validateCustomMap(structural.body) : []), [structural]);
  const issueTiles = useMemo(() => issues.flatMap((i) => i.tiles ?? []), [issues]);
  const issueKeys = useMemo(() => new Set(issueTiles.map((p) => `${p.x},${p.y}`)), [issueTiles]);
  const playable = structural.ok && issues.length === 0;
  const dirty = draftDirty(draft);

  const applyAt = useCallback((p: Pos) => {
    const { tool, brush, symmetry, edit } = store();
    if (tool.kind === 'SPAWN') edit((b) => placeSpawn(b, tool.team, p, symmetry));
    else edit((b) => paintTiles(b, symmetricTiles(b, p, symmetry), tool.kind === 'ERASE' ? '.' : brush));
  }, [store]);

  // Keyboard: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y. Never while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement)?.closest('input,textarea,select')) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); store().undo(); }
      else if ((key === 'z' && e.shiftKey) || key === 'y') { e.preventDefault(); store().redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);

  // Grid strokes: pointer down starts one undo step, moves paint, release ends it (mouse + touch).
  const painting = useRef(false);
  const last = useRef<string | null>(null);
  const cellAt = (x: number, y: number): Pos | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-cell]');
    if (!el) return null;
    const [cx, cy] = el.dataset.cell!.split(',').map(Number);
    return { x: cx!, y: cy! };
  };
  const onDown = (e: ReactPointerEvent) => {
    const p = cellAt(e.clientX, e.clientY);
    if (!p) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    store().beginStroke();
    painting.current = store().tool.kind !== 'SPAWN';
    last.current = `${p.x},${p.y}`;
    applyAt(p);
  };
  const onMove = (e: ReactPointerEvent) => {
    if (!painting.current) return;
    const p = cellAt(e.clientX, e.clientY);
    if (!p || last.current === `${p.x},${p.y}`) return;
    // Fast drags skip cells between two pointer events: paint the whole segment.
    const [lx, ly] = (last.current ?? `${p.x},${p.y}`).split(',').map(Number) as [number, number];
    const steps = Math.max(Math.abs(p.x - lx), Math.abs(p.y - ly));
    for (let i = 1; i <= steps; i++) applyAt({ x: Math.round(lx + ((p.x - lx) * i) / steps), y: Math.round(ly + ((p.y - ly) * i) / steps) });
    last.current = `${p.x},${p.y}`;
  };
  const onUp = () => {
    if (last.current !== null) store().endStroke();
    painting.current = false;
    last.current = null;
  };
  const paintFromPreview = useCallback((p: Pos) => {
    store().beginStroke();
    applyAt(p);
    store().endStroke();
  }, [applyAt, store]);

  const save = async () => {
    if (!structural.ok) return setMessage({ kind: 'error', text: structural.errors[0] ?? 'El mapa no es válido.' });
    if (!cloud) return setMessage({ kind: 'error', text: 'Inicia sesión para guardar mapas.' });
    setSaving(true);
    setMessage(null);
    const d = store().draft!;
    const r = d.mapId && d.revision ? await mapsApi.save(d.mapId, d.revision, structural.body) : await mapsApi.create(structural.body);
    setSaving(false);
    if (!r.ok) {
      setMessage({ kind: 'error', text: r.error.code === 'REVISION_CONFLICT' ? 'Este mapa cambió en otra sesión. Vuelve a Mis mapas y ábrelo de nuevo; tu versión sigue aquí sin guardar.' : r.error.message });
      return;
    }
    const m = r.data.map;
    store().markSaved(m.id, m.revision, m.shareCode, structural.body);
    setMessage({ kind: 'ok', text: m.status === 'READY' ? `Guardado · revisión ${m.revision} · jugable` : `Guardado como borrador · revisión ${m.revision}` });
  };
  const test = (mode: 'EXPLORE' | 'AI') => {
    if (!playable || !structural.ok) return;
    useBattleStore.getState().startMapTest(customMapScenario(structural.body, heroId, mode));
  };
  const leave = () => {
    if (dirty && !leaving) return setLeaving(true);
    store().close();
  };
  const setBody = (next: (b: CustomMapBody) => CustomMapBody) => store().edit(next);
  const shareReady = !!draft?.shareCode && !dirty && playable;
  const { columns, rows } = body.size;
  const spawnLabel = (x: number, y: number) => {
    for (const team of ['A', 'B'] as const) {
      const i = body.spawns[team].findIndex((p) => p.x === x && p.y === y);
      if (i >= 0) return `${team}${i + 1}`;
    }
    return null;
  };

  return (
    <div className="forge-editor" data-tool={tool.kind}>
      <header className="forge-editor-bar">
        <button type="button" className="forge-quiet" onClick={leave}>{leaving ? 'Salir sin guardar' : '‹ Mis mapas'}</button>
        <label className="forge-name">
          <span className="sr-only">Nombre del mapa</span>
          <input value={body.name} maxLength={L.maxNameLength} onChange={(e) => setBody((b) => ({ ...b, name: e.target.value }))} aria-label="Nombre del mapa" />
        </label>
        <span className="forge-status" data-status={playable ? 'READY' : 'DRAFT'}>{playable ? 'Jugable' : 'Borrador'}</span>
        {draft?.revision && <span className="forge-rev">rev. {draft.revision}{dirty ? ' · sin guardar' : ''}</span>}
        <div className="forge-history" role="group" aria-label="Historial">
          <button type="button" onClick={() => store().undo()} disabled={!past.length} title="Deshacer (Ctrl+Z)" aria-label="Deshacer">↶</button>
          <button type="button" onClick={() => store().redo()} disabled={!future.length} title="Rehacer (Ctrl+Shift+Z)" aria-label="Rehacer">↷</button>
        </div>
        <button type="button" className="forge-primary" onClick={() => void save()} disabled={saving || !cloud || !structural.ok || (!dirty && !!draft?.mapId)} title={!cloud ? 'Inicia sesión para guardar' : undefined}>{saving ? 'Guardando…' : 'Guardar'}</button>
      </header>
      {message && <p className={message.kind === 'ok' ? 'forge-ok' : 'forge-error'} role={message.kind === 'ok' ? 'status' : 'alert'}>{message.text}</p>}
      <div className="forge-workspace">
        <aside className="forge-tools" aria-label="Herramientas">
          <section>
            <h4>Herramienta</h4>
            <div className="forge-tool-row" role="radiogroup" aria-label="Herramienta">
              <button type="button" role="radio" aria-checked={tool.kind === 'BRUSH'} onClick={() => store().setTool({ kind: 'BRUSH' })}>Pincel</button>
              <button type="button" role="radio" aria-checked={tool.kind === 'ERASE'} onClick={() => store().setTool({ kind: 'ERASE' })}>Borrar</button>
              <button type="button" role="radio" aria-checked={tool.kind === 'SPAWN' && tool.team === 'A'} className="forge-team-a" onClick={() => store().setTool({ kind: 'SPAWN', team: 'A' })}>Inicio A</button>
              <button type="button" role="radio" aria-checked={tool.kind === 'SPAWN' && tool.team === 'B'} className="forge-team-b" onClick={() => store().setTool({ kind: 'SPAWN', team: 'B' })}>Inicio B</button>
            </div>
          </section>
          {TILE_GROUPS.map((group) => (
            <section key={group.id}>
              <h4>{group.label}</h4>
              <div className="forge-palette" role="radiogroup" aria-label={group.label}>
                {MAP_TILE_CHARS.filter((ch) => MAP_TILES[ch].group === group.id).map((ch) => (
                  <button key={ch} type="button" role="radio" aria-checked={tool.kind === 'BRUSH' && brush === ch} title={TILE_HINT[ch]} onClick={() => store().setBrush(ch)}>
                    <Swatch ch={ch} />
                    <span>{MAP_TILES[ch].name}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
          <section>
            <h4>Simetría</h4>
            <div className="forge-tool-row" role="radiogroup" aria-label="Simetría">
              {(['NONE', 'POINT', 'MIRROR'] as const).map((s) => (
                <button key={s} type="button" role="radio" aria-checked={symmetry === s} onClick={() => store().setSymmetry(s)}>{SYMMETRY_LABEL[s]}</button>
              ))}
            </div>
            <button type="button" className="forge-fill" onClick={() => setBody((b) => fillMap(b, tool.kind === 'ERASE' ? '.' : brush))}>Rellenar con {MAP_TILES[tool.kind === 'ERASE' ? '.' : brush].name}</button>
          </section>
        </aside>
        <div className="forge-canvas-column">
          <div className="forge-grid-wrap">
            <div
              className="forge-grid"
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, aspectRatio: `${columns} / ${rows}`, '--cols': columns, '--rows': rows } as CSSProperties}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              role="grid"
              aria-label={`Editor de casillas ${columns} por ${rows}`}
            >
              {body.layout.flatMap((row, y) => [...row].map((ch, x) => {
                const spawn = spawnLabel(x, y);
                return (
                  <span
                    key={`${x},${y}`}
                    role="gridcell"
                    data-cell={`${x},${y}`}
                    className={`${tileClass(ch)}${issueKeys.has(`${x},${y}`) ? ' is-issue' : ''}`}
                    aria-label={`${x + 1},${y + 1} ${MAP_TILES[ch as MapTileChar]?.name ?? ''}${spawn ? ` · inicio ${spawn}` : ''}`}
                  >
                    {'obstacleId' in (MAP_TILES[ch as MapTileChar] ?? {}) && <img src={MATERIAL_PAINTINGS[(MAP_TILES[ch as MapTileChar] as { obstacleId: string }).obstacleId]} alt="" draggable={false} />}
                    {spawn && <b className="forge-spawn" data-team={spawn[0]}>{spawn}</b>}
                  </span>
                );
              }))}
            </div>
          </div>
          <Suspense fallback={<div className="forge-preview"><p className="forge-preview-status" role="status">Preparando la arena…</p></div>}>
            <MapPreview body={body} heroId={heroId} highlight={issueTiles} onPaint={paintFromPreview} />
          </Suspense>
        </div>
        <aside className="forge-inspector" aria-label="Configuración y validación">
          <section>
            <h4>Dimensiones</h4>
            <div className="forge-size">
              <label>Columnas
                <input type="number" min={L.minColumns} max={L.maxColumns} value={columns}
                  onChange={(e) => { const c = Math.max(L.minColumns, Math.min(L.maxColumns, Math.floor(Number(e.target.value) || columns))); if (c * rows <= L.maxTiles) setBody((b) => resizeMap(b, c, b.size.rows)); }} />
              </label>
              <label>Filas
                <input type="number" min={L.minRows} max={L.maxRows} value={rows}
                  onChange={(e) => { const r = Math.max(L.minRows, Math.min(L.maxRows, Math.floor(Number(e.target.value) || rows))); if (r * columns <= L.maxTiles) setBody((b) => resizeMap(b, b.size.columns, r)); }} />
              </label>
            </div>
            <small>{columns * rows}/{L.maxTiles} casillas · {L.minColumns}–{L.maxColumns} × {L.minRows}–{L.maxRows}</small>
          </section>
          <section>
            <h4>Ambientación</h4>
            <select value={body.ambience} onChange={(e) => setBody((b) => ({ ...b, ambience: e.target.value as MapAmbienceId }))} aria-label="Ambientación">
              {MAP_AMBIENCES.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </section>
          <section>
            <h4>Descripción</h4>
            <textarea value={body.description} maxLength={L.maxDescriptionLength} rows={3} onChange={(e) => setBody((b) => ({ ...b, description: e.target.value }))} aria-label="Descripción" />
          </section>
          <section className="forge-validation" aria-live="polite">
            <h4>Validación</h4>
            {!structural.ok && <ul>{structural.errors.map((e) => <li key={e} data-severity="error">{e.replace(/^[A-Z_]+: /, '')}</li>)}</ul>}
            {structural.ok && issues.length === 0 && <p className="forge-valid" data-modes={body.spawns.A.length === 2 && body.spawns.B.length === 2 ? '1v1 2v2' : '1v1'}>✓ Compatible con {body.spawns.A.length === 2 && body.spawns.B.length === 2 ? '1v1 y 2v2 (Batalla por Equipos)' : '1v1 · coloca dos inicios por equipo para 2v2'}.</p>}
            {issues.length > 0 && <ul>{issues.map((i) => <li key={i.code + (i.team ?? '')} data-severity="error">{i.message}</li>)}</ul>}
            <small>Inicios: A {body.spawns.A.length}/{L.maxSpawnsPerTeam} · B {body.spawns.B.length}/{L.maxSpawnsPerTeam}</small>
          </section>
          <section>
            <h4>Probar</h4>
            <div className="forge-test">
              <button type="button" disabled={!playable} onClick={() => test('EXPLORE')} title="Tu campeón solo, en el inicio A1">Recorrer el mapa</button>
              <button type="button" disabled={!playable} onClick={() => test('AI')} title="Enemigos de la IA en los inicios del equipo B">Combate contra IA</button>
            </div>
            <small>{playable ? 'Partida local con tu campeón y mazo. No otorga recompensas ni progreso.' : 'Corrige la validación para probar el mapa.'}</small>
          </section>
          <section>
            <h4>Compartir</h4>
            {shareReady ? (
              <div className="forge-share">
                <code>{draft!.shareCode}</code>
                <button type="button" onClick={() => { void navigator.clipboard?.writeText(draft!.shareCode!).catch(() => undefined); setMessage({ kind: 'ok', text: 'Código copiado.' }); }}>Copiar</button>
              </div>
            ) : (
              <small>{!cloud ? 'Inicia sesión para compartir.' : !playable ? 'Solo los mapas jugables se comparten.' : 'Guarda los cambios para compartir esta versión.'}</small>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
