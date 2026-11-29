import type { Pos } from '../domain/core/position';
import type { ScenarioDef } from '../domain/scenario';
import { DUEL_SCENARIO } from '../pvp/duel';
import { customPvpMap, parseCustomMapRef, type CustomMapBody, type MapAmbienceId, type RoomCustomMap } from '../maps/custom-map';

/**
 * Official 2v2 arenas (Arcane Team Battles 1.0). Existing terrain only (void, cover, hazard,
 * arcane), 180° point-symmetric layouts and spawns, so neither team starts with a positional edge.
 * Spawns are in SEAT order: A1, B1, A2, B2. 1v1 maps are untouched.
 */
export interface TeamMapDefinition {
  id: string;
  name: string;
  description: string;
  layout: readonly string[];
  /** Seat order: [A1, B1, A2, B2]. */
  spawns: readonly [Pos, Pos, Pos, Pos];
  legend?: ScenarioDef['legend'];
  ambience?: MapAmbienceId;
}
const OFFICIAL_LEGEND: ScenarioDef['legend'] = {
  '.': {},
  '#': { terrain: 'VOID' },
  C: { terrain: 'COVER' },
  H: { terrain: 'HAZARD' },
  A: { terrain: 'ARCANE' },
};
export const TEAM_MAPS: readonly TeamMapDefinition[] = [
  {
    id: 'team_courtyard',
    name: 'Patio de los Cuatro',
    description: 'Arena abierta: cada equipo parte de un extremo.',
    layout: Array.from({ length: 8 }, () => '..........'),
    spawns: [{ x: 2, y: 0 }, { x: 7, y: 7 }, { x: 7, y: 0 }, { x: 2, y: 7 }],
  },
  {
    id: 'team_bridge',
    name: 'Puentes gemelos',
    description: 'Dos pasos centrales entre abismos, cobertura en las esquinas y brasas en el centro.',
    layout: [
      '..........',
      '.C......C.',
      '....HH....',
      '.##....##.',
      '.##....##.',
      '....HH....',
      '.C......C.',
      '..........',
    ],
    spawns: [{ x: 1, y: 0 }, { x: 8, y: 7 }, { x: 8, y: 0 }, { x: 1, y: 7 }],
  },
  {
    id: 'team_sanctum',
    name: 'Santuario de los Pactos',
    description: 'Plataformas rotas, cobertura, peligro y runas arcanas para cuatro campeones.',
    layout: [
      '##......##',
      '#..A..C..#',
      '..C....H..',
      '.#..##..#.',
      '.#..##..#.',
      '..H....C..',
      '#..C..A..#',
      '##......##',
    ],
    spawns: [{ x: 2, y: 0 }, { x: 7, y: 7 }, { x: 7, y: 0 }, { x: 2, y: 7 }],
  },
];
export const DEFAULT_TEAM_MAP = 'team_courtyard';

export function teamMap(id: unknown): TeamMapDefinition {
  const map = TEAM_MAPS.find((m) => m.id === id);
  if (!map) throw Error('INVALID_MAP');
  return map;
}

/** A frozen custom revision is 2v2-playable when it is READY and declares two spawns per team. */
export const teamCompatibleBody = (body: Pick<CustomMapBody, 'spawns'>): boolean =>
  body.spawns.A.length === 2 && body.spawns.B.length === 2;

/** Team arena of a frozen custom revision (validated READY by the Worker before reaching here). */
export function customTeamMap(custom: RoomCustomMap): TeamMapDefinition {
  const ref = parseCustomMapRef(custom.ref);
  if (!ref || !teamCompatibleBody(custom.map)) throw Error('INVALID_MAP');
  const pvp = customPvpMap(custom.map, ref.mapId, ref.revision);
  const { A, B } = custom.map.spawns;
  return {
    id: custom.ref,
    name: custom.name,
    description: custom.map.description,
    layout: [...custom.map.layout],
    spawns: [{ ...A[0]! }, { ...B[0]! }, { ...A[1]! }, { ...B[1]! }],
    legend: pvp.legend,
    ambience: custom.map.ambience,
  };
}

export function teamScenario(map: TeamMapDefinition): ScenarioDef {
  return {
    ...DUEL_SCENARIO,
    id: 'private_team_battle',
    name: map.name,
    layout: [...map.layout],
    legend: map.legend ?? OFFICIAL_LEGEND,
    hero: { heroId: 'mage', pos: map.spawns[0] },
  };
}
