import { useEffect, useRef, useState } from 'react';
import { BattleCanvas } from '../pixi/BattleCanvas';
import type { BoardViewModel } from '../pixi/viewModel';
import { DEFAULT_CONTENT } from '../../game';
import type { GameState, Pos, Unit } from '../../game';
import { createBattle } from '../../game/engine/setup';
import {
  customMapScenario,
  isWalkableTile,
  MAP_TEAMS,
  tileAtMap,
  type CustomMapBody,
} from '../../game/maps/custom-map';

/** A rival figure for team B markers: another released champion, so both sides read apart. */
const rivalOf = (heroId: string) => (['warrior', 'mage', 'summoner'].find((id) => id !== heroId && DEFAULT_CONTENT.heroes[id]) ?? heroId);

/**
 * Real-renderer preview state: the map built by the engine itself (`createBattle`), with one
 * champion figure per spawn (team A = selected champion, team B = a rival champion). Returns
 * null when not even one tile can hold a figure.
 */
export function previewState(body: CustomMapBody, heroId: string): GameState | null {
  const spawns = MAP_TEAMS.flatMap((team) => body.spawns[team].map((pos, index) => ({ team, pos, index })));
  const anchor =
    spawns.find((s) => isWalkableTile(tileAtMap(body, s.pos)))?.pos ??
    body.layout.flatMap((row, y) => [...row].map((_, x) => ({ x, y }))).find((p) => isWalkableTile(tileAtMap(body, p)));
  if (!anchor) return null;
  let state: GameState;
  try {
    state = structuredClone(createBattle(customMapScenario({ ...body, spawns: { A: [anchor], B: [] } }, heroId), DEFAULT_CONTENT, 1).state) as GameState;
  } catch {
    return null;
  }
  const hero = state.units.find((u) => u.kind === 'HERO')!;
  const rival = rivalOf(heroId);
  state.units = spawns.map(({ team, pos, index }): Unit => {
    const defId = team === 'A' ? heroId : rival;
    const def = DEFAULT_CONTENT.heroes[defId];
    return {
      ...hero,
      id: `spawn-${team}-${index}`,
      defId,
      name: `${team}${index + 1} · ${def?.name ?? defId}`,
      faction: team === 'A' ? 'PLAYER' : 'ENEMY',
      pos: { ...pos },
      hp: def?.maxHp ?? hero.maxHp,
      maxHp: def?.maxHp ?? hero.maxHp,
      shield: 0,
      statuses: [],
    };
  });
  state.player.heroId = state.units[0]?.id ?? hero.id;
  state.intents = [];
  return state;
}

export function MapPreview({
  body,
  heroId,
  highlight,
  onPaint,
}: {
  body: CustomMapBody;
  heroId: string;
  /** Tiles to outline (validation problems). */
  highlight: readonly Pos[];
  onPaint(pos: Pos): void;
}) {
  const host = useRef<HTMLDivElement>(null),
    canvas = useRef<BattleCanvas | null>(null),
    paint = useRef(onPaint);
  const [ready, setReady] = useState(false),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    paint.current = onPaint;
  }, [onPaint]);
  useEffect(() => {
    if (!host.current) return;
    let alive = true;
    const board = new BattleCanvas({
      onTileHover: () => {},
      onTileClick: (pos) => paint.current(pos),
      onTileTap: (candidates) => {
        if (candidates[0]) paint.current(candidates[0]);
      },
      onCancel: () => {},
      onPlaybackChange: () => {},
      onHandPulse: () => {},
      introVariant: () => 'QUICK',
      onIntroBeat: () => {},
      onTurnBanner: () => {},
    });
    canvas.current = board;
    void board
      .mount(host.current)
      .then(() => {
        if (alive) setReady(true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      board.destroy();
      canvas.current = null;
    };
  }, []);
  const state = useRef<GameState | null>(null);
  useEffect(() => {
    if (!ready || !canvas.current) return;
    // One render per frame while dragging a brush.
    const frame = requestAnimationFrame(() => {
      const next = previewState(body, heroId);
      state.current = next;
      if (!next || !canvas.current) return;
      const vm: BoardViewModel = {
        state: next,
        content: DEFAULT_CONTENT,
        heroId: next.player.heroId,
        interactive: true,
        hoverTile: null,
        aimArmed: false,
        moveTiles: [],
        hoverPath: [],
        targetTiles: [...highlight],
        preview: null,
        intents: [],
        focusedEnemyId: null,
      };
      canvas.current.render(vm);
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, body, heroId, highlight]);
  const camera = (action: 'left' | 'right' | 'reset' | 'out' | 'in') => canvas.current?.cameraControl(action);
  return (
    <div className="forge-preview" data-ready={ready ? 'yes' : 'no'}>
      <div className="forge-preview-stage" ref={host} aria-label="Vista previa real del mapa" />
      {!ready && !failed && <p className="forge-preview-status" role="status">Preparando la arena…</p>}
      {failed && <p className="forge-preview-status" role="alert">No se pudo cargar la vista previa.</p>}
      <div className="forge-camera" role="toolbar" aria-label="Cámara">
        <button type="button" onClick={() => camera('left')} title="Rotar a la izquierda" aria-label="Rotar a la izquierda">⟲</button>
        <button type="button" onClick={() => camera('out')} title="Alejar" aria-label="Alejar">−</button>
        <button type="button" onClick={() => camera('reset')} title="Centrar" aria-label="Centrar cámara">◎</button>
        <button type="button" onClick={() => camera('in')} title="Acercar" aria-label="Acercar">+</button>
        <button type="button" onClick={() => camera('right')} title="Rotar a la derecha" aria-label="Rotar a la derecha">⟳</button>
      </div>
    </div>
  );
}
