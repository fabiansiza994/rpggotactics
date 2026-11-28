import { describe, expect, it } from 'vitest';
import {
  blankCustomMap,
  customMapScenario,
  customPvpMap,
  fillMap,
  officialTemplate,
  paintTiles,
  placeSpawn,
  resizeMap,
  sanitizeCustomMap,
  serializeCustomMap,
  symmetricTiles,
  validateCustomMap,
  mapStatus,
  MAP_TILE_CHARS,
  type CustomMapBody,
} from '../src/game/maps/custom-map';
import { CUSTOM_MAP_LIMITS } from '../src/game/maps/limits';
import { createBattle } from '../src/game/engine/setup';
import { DEFAULT_CONTENT } from '../src/game/data';
import { PVP_MAPS } from '../src/game/pvp/maps';
import { GameEngine } from '../src/game';

const codes = (body: CustomMapBody) => validateCustomMap(body).map((i) => i.code);
const clone = (body: CustomMapBody): CustomMapBody => JSON.parse(serializeCustomMap(body));

describe('custom map: structural sanitizer', () => {
  it('accepts a blank map and round-trips it byte for byte', () => {
    const body = blankCustomMap();
    const result = sanitizeCustomMap(JSON.parse(serializeCustomMap(body)));
    expect(result.ok).toBe(true);
    if (result.ok) expect(serializeCustomMap(result.body)).toBe(serializeCustomMap(body));
  });

  it('rejects extra keys, scripts, urls, arbitrary legends and stats', () => {
    const base = JSON.parse(serializeCustomMap(blankCustomMap()));
    expect(sanitizeCustomMap({ ...base, script: 'alert(1)' }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, legend: { Z: { terrain: 'FIRE' } } }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, stats: { hp: 99 } }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, name: 'Mira https://evil.example' }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, description: 'javascript:alert(1)' }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, name: 'a‮b' }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, spawns: { A: [{ x: 1, y: 0, hp: 9 }], B: [] } }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, ambience: 'my_own_url' }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, schemaVersion: 2 }).ok).toBe(false);
    const bad = { ...base, layout: base.layout.map((r: string, i: number) => (i ? r : 'F' + r.slice(1))) };
    expect(sanitizeCustomMap(bad).ok).toBe(false); // FIRE is not a scenery tile
    expect(sanitizeCustomMap(null).ok).toBe(false);
    expect(sanitizeCustomMap([]).ok).toBe(false);
  });

  it('enforces dimensions, tile cap, name length and spawn bounds', () => {
    const L = CUSTOM_MAP_LIMITS;
    for (const [c, r] of [[L.minColumns - 1, 7], [L.maxColumns + 1, 7], [9, L.minRows - 1], [9, L.maxRows + 1]] as const)
      expect(sanitizeCustomMap(JSON.parse(serializeCustomMap(blankCustomMap(c, r)))).ok).toBe(false);
    for (const [c, r] of [[L.minColumns, L.minRows], [L.maxColumns, L.maxRows]] as const)
      expect(sanitizeCustomMap(JSON.parse(serializeCustomMap(blankCustomMap(c, r)))).ok).toBe(true);
    expect(L.maxColumns * L.maxRows).toBeLessThanOrEqual(L.maxTiles);
    const base = JSON.parse(serializeCustomMap(blankCustomMap()));
    expect(sanitizeCustomMap({ ...base, name: 'x'.repeat(41) }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, name: '   ' }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, spawns: { A: [{ x: 9, y: 0 }], B: [] } }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, spawns: { A: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], B: [] } }).ok).toBe(false);
    expect(sanitizeCustomMap({ ...base, size: { columns: 9.5, rows: 7 } }).ok).toBe(false);
  });

  it('the largest legal map fits in 4 KB', () => {
    const body = { ...blankCustomMap(12, 10, 'n'.repeat(40)), description: 'd'.repeat(160) };
    body.spawns = { A: [{ x: 0, y: 0 }, { x: 1, y: 0 }], B: [{ x: 10, y: 9 }, { x: 11, y: 9 }] };
    expect(new TextEncoder().encode(serializeCustomMap(body)).length).toBeLessThan(CUSTOM_MAP_LIMITS.maxBodyBytes);
  });
});

describe('custom map: gameplay validator', () => {
  it('a blank 1v1 map is READY and builds a real battle', () => {
    const body = blankCustomMap();
    expect(validateCustomMap(body)).toEqual([]);
    expect(mapStatus(body)).toBe('READY');
    expect(() => createBattle(customMapScenario(body, 'mage'), DEFAULT_CONTENT, 3)).not.toThrow();
  });

  it('flags missing, blocked, hazardous, overlapping and close spawns', () => {
    const body = blankCustomMap();
    expect(codes({ ...body, spawns: { A: [], B: body.spawns.B } })).toContain('SPAWNS_MISSING');
    expect(codes(paintTiles(body, [body.spawns.A[0]!], '#'))).toContain('SPAWN_BLOCKED');
    expect(codes(paintTiles(body, [body.spawns.A[0]!], 'P'))).toContain('SPAWN_BLOCKED');
    expect(codes(paintTiles(body, [body.spawns.A[0]!], 'H'))).toContain('SPAWN_HAZARD');
    expect(codes(paintTiles(body, [body.spawns.A[0]!], 'L'))).toContain('SPAWN_HAZARD');
    expect(codes({ ...body, spawns: { A: [{ x: 4, y: 0 }, { x: 4, y: 0 }], B: body.spawns.B } })).toContain('SPAWN_OVERLAP');
    expect(codes({ ...body, spawns: { A: [{ x: 4, y: 2 }], B: [{ x: 4, y: 4 }] } })).toContain('SPAWNS_TOO_CLOSE');
    expect(codes({ ...body, spawns: { A: [{ x: 4, y: 0 }], B: [{ x: 4, y: 4 }] } })).not.toContain('SPAWNS_TOO_CLOSE');
  });

  it('requires 50 % walkable tiles and a path between every spawn', () => {
    const body = blankCustomMap(9, 7);
    const wall = Array.from({ length: 9 }, (_, x) => ({ x, y: 3 }));
    expect(codes(paintTiles(body, wall, '#'))).toEqual(['DISCONNECTED']);
    expect(codes(paintTiles(body, wall, 'P'))).toEqual(['DISCONNECTED']); // obstacles block too
    expect(codes(paintTiles(body, wall.slice(1), '#'))).toEqual([]); // one gap is enough
    const voids = fillMap(body, '#');
    const keep = paintTiles(voids, [...body.spawns.A, ...body.spawns.B], '.');
    expect(codes(keep)).toEqual(expect.arrayContaining(['WALKABLE_RATIO', 'DISCONNECTED']));
    // Hazards are walkable: a lava river with no bridge still connects (it only hurts).
    expect(codes(paintTiles(body, wall, 'L'))).toEqual([]);
  });

  it('every palette tile builds an engine battle', () => {
    for (const ch of MAP_TILE_CHARS) {
      const body = paintTiles(blankCustomMap(), [{ x: 1, y: 3 }, { x: 7, y: 3 }], ch);
      expect(validateCustomMap(body)).toEqual([]);
      const { state } = createBattle(customMapScenario(body, 'mage'), DEFAULT_CONTENT, 1);
      expect(state.board.width).toBe(9);
    }
  });

  it('minimum and maximum boards are playable for 1v1 and 2v2 layouts', () => {
    const small = blankCustomMap(5, 5);
    expect(validateCustomMap(small)).toEqual([]);
    const big = blankCustomMap(12, 10);
    big.spawns = { A: [{ x: 4, y: 0 }, { x: 7, y: 0 }], B: [{ x: 4, y: 9 }, { x: 7, y: 9 }] };
    expect(validateCustomMap(big)).toEqual([]);
  });
});

describe('custom map: templates and authoring helpers', () => {
  it('official arenas become READY editable copies without touching the originals', () => {
    const before = JSON.stringify(PVP_MAPS);
    for (const map of PVP_MAPS) {
      const copy = officialTemplate(map.id);
      expect(sanitizeCustomMap(JSON.parse(serializeCustomMap(copy))).ok).toBe(true);
      expect(validateCustomMap(copy)).toEqual([]);
      copy.layout[0] = '#'.repeat(copy.size.columns);
    }
    expect(JSON.stringify(PVP_MAPS)).toBe(before);
    // Classic duel really plays its 6x9 board.
    expect(officialTemplate('classic').size).toEqual({ columns: 9, rows: 6 });
  });

  it('symmetry, fill, resize and spawn placement', () => {
    const body = blankCustomMap(9, 7);
    expect(symmetricTiles(body, { x: 1, y: 1 }, 'POINT')).toEqual([{ x: 1, y: 1 }, { x: 7, y: 5 }]);
    expect(symmetricTiles(body, { x: 1, y: 1 }, 'MIRROR')).toEqual([{ x: 1, y: 1 }, { x: 1, y: 5 }]);
    expect(symmetricTiles(body, { x: 4, y: 3 }, 'POINT')).toEqual([{ x: 4, y: 3 }]);
    expect(fillMap(body, 'C').layout.every((r) => r === 'CCCCCCCCC')).toBe(true);
    const small = resizeMap(body, 5, 5);
    expect(small.layout).toHaveLength(5);
    expect(small.spawns.B).toEqual([]); // (4,6) fell outside
    let s = placeSpawn(body, 'A', { x: 2, y: 0 }, 'POINT');
    expect(s.spawns.A).toContainEqual({ x: 2, y: 0 });
    expect(s.spawns.B).toContainEqual({ x: 6, y: 6 });
    s = placeSpawn(s, 'A', { x: 2, y: 0 });
    expect(s.spawns.A).not.toContainEqual({ x: 2, y: 0 }); // toggle off
    s = placeSpawn(body, 'B', body.spawns.A[0]!);
    expect(s.spawns.A).toEqual([]); // one spawn per tile
  });

  it('PvP view and AI scenario use the frozen body', () => {
    const body = blankCustomMap();
    const pvp = customPvpMap(body, 'map_X', 3);
    expect(pvp.id).toBe('custom:map_X@3');
    expect(pvp.playerSpawns).toEqual([body.spawns.A[0], body.spawns.B[0]]);
    const ai = customMapScenario({ ...body, spawns: { A: body.spawns.A, B: [{ x: 2, y: 6 }, { x: 6, y: 6 }] } }, 'mage', 'AI');
    expect(ai.enemies.map((e) => e.enemyId)).toEqual(['orc_warrior', 'dark_shaman']);
    const edited = clone(body);
    edited.layout[3] = '#########';
    expect(pvp.layout[3]).toBe('.........');
  });
});

describe('custom map: AI test compatibility (existing PvE AI)', () => {
  /** The champion passes every turn: the existing AI must path to it and fight on any legal map. */
  const play = (body: CustomMapBody, heroId: string) => {
    const engine = new GameEngine(customMapScenario(body, heroId, 'AI'), DEFAULT_CONTENT, 7);
    const hero = () => engine.state.units.find((u) => u.kind === 'HERO');
    const maxHp = hero()!.maxHp;
    for (let turn = 0; turn < 30 && !engine.state.outcome; turn++) {
      const hand = engine.state.player.hand;
      const r = engine.dispatch({ type: 'END_TURN' });
      if (!r.ok) expect(engine.dispatch({ type: 'END_TURN', discardUid: hand[0]!.uid }).ok).toBe(true);
    }
    return { state: engine.state, damaged: !hero() || hero()!.hp < maxHp };
  };
  const obstacleMap = () => {
    const body = blankCustomMap(12, 10);
    body.spawns = { A: [{ x: 1, y: 0 }], B: [{ x: 4, y: 9 }, { x: 8, y: 9 }] };
    return paintTiles(paintTiles(body, [3, 4, 5, 7, 8].map((x) => ({ x, y: 5 })), 'P'), [{ x: 0, y: 4 }, { x: 11, y: 4 }], 'L');
  };
  it.each([
    ['small 5x5', () => ({ ...blankCustomMap(5, 5), spawns: { A: [{ x: 2, y: 0 }], B: [{ x: 1, y: 4 }, { x: 3, y: 4 }] } })],
    ['large 12x10 with obstacles and lava', obstacleMap],
    ['official template', () => officialTemplate('shattered_sanctum')],
  ])('%s: enemies reach and attack the champion', (_, make) => {
    const body = make();
    expect(validateCustomMap(body)).toEqual([]);
    const { damaged } = play(body, 'mage');
    expect(damaged).toBe(true);
  });
});
