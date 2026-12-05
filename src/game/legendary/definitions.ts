import type { GameContent, HeroDef } from "../domain/content";
export const LEGENDARY_PROTOCOL = "ranked-legendary-1";
export const BOSS_IDS = ["ogre_king", "abyss_phantom"] as const;
export type BossId = (typeof BOSS_IDS)[number];
export type BossAbility =
  | "BRUTAL_AXE"
  | "ROYAL_CHARGE"
  | "KING_STOMP"
  | "ABYSS_SPEAR"
  | "VOID_RIFT"
  | "SPECTRAL_SHIFT"
  | "SUMMON_SHADOWS"
  | "PHASE";
export interface BossDefinition {
  id: BossId;
  name: string;
  hp: number;
  armor: number;
  move: number;
  range: number;
  damage: number;
  specialDamage: number;
  phaseAt: number;
  phaseMove: number;
  cooldown: number;
  maxShadows: number;
  shadowLifetime: number;
  maxRounds: number;
}
/** Initial local tuning: normal champions have20–24HP,3MP; normal bot win10RP, human20RP.
 * Boss specials respect authored geometry; new encounters resolve anticipation and impact in one turn. No player card statistic changes. */
export const BOSS_DEFINITIONS: Record<BossId, BossDefinition> = {
  ogre_king: {
    id: "ogre_king",
    name: "Rey Ogro",
    hp: 42,
    armor: 0,
    move: 3,
    range: 1,
    damage: 4,
    specialDamage: 6,
    phaseAt: 0.5,
    phaseMove: 1,
    cooldown: 3,
    maxShadows: 0,
    shadowLifetime: 0,
    maxRounds: 45,
  },
  abyss_phantom: {
    id: "abyss_phantom",
    name: "Fantasma del Abismo",
    hp: 34,
    armor: 0,
    move: 2,
    range: 4,
    damage: 3,
    specialDamage: 5,
    phaseAt: 0.5,
    phaseMove: 1,
    cooldown: 3,
    maxShadows: 2,
    shadowLifetime: 3,
    maxRounds: 45,
  },
};
export const isBossId = (id: unknown): id is BossId =>
  BOSS_IDS.includes(id as BossId);
export function bossDefinition(id: BossId, level = 0): BossDefinition {
  const d = BOSS_DEFINITIONS[id],
    tier = Math.max(0, Math.min(5, Math.floor(level)));
  return {
    ...d,
    hp: d.hp + tier * 3,
    damage: d.damage + Math.floor(tier / 3),
    specialDamage: d.specialDamage + Math.floor(tier / 3),
  };
}
export function legendaryContent(content: GameContent): GameContent {
  const heroes = { ...content.heroes };
  for (const id of BOSS_IDS) {
    const b = BOSS_DEFINITIONS[id];
    const h: HeroDef = {
      id,
      name: b.name,
      maxHp: b.hp,
      maxEnergy: 0,
      movePoints: b.move,
      startingHandSize: 0,
      drawPerTurn: 0,
      maxHandSize: 0,
      handSize: 0,
      deck: [],
      visualKey: id,
    };
    heroes[id] = h;
  }
  return {
    ...content,
    heroes,
    enemies: {
      ...content.enemies,
      abyss_shadow: {
        id: "abyss_shadow",
        name: "Sombra abisal",
        role: "FRONTLINER",
        rank: "NORMAL",
        maxHp: 3,
        armor: 0,
        moveRange: 2,
        behavior: { type: "MELEE", damage: 1, damageType: "ARCANE" },
        visualKey: "abyss_shadow",
      },
    },
  };
}
export interface LegendaryState {
  version: typeof LEGENDARY_PROTOCOL;
  bossId: BossId;
  /** Absent on admitted historical encounters: retain their announced-turn rules. */
  immediateAttacks?: true;
  unitId: string;
  level: number;
  phase: 1 | 2;
  bossTurns: number;
  actedTurn: number;
  ready: Partial<Record<BossAbility, number>>;
  announced?: {
    ability: "ROYAL_CHARGE" | "VOID_RIFT";
    tiles: { x: number; y: number }[];
    origin: { x: number; y: number };
    dueBossTurn: number;
  };
  shadows: { unitId: string; expiresBossTurn: number;readyBossTurn:number }[];
}
export const BOSS_ABILITY_LABELS:Record<BossAbility,string>={BRUTAL_AXE:'Hachazo Brutal',ROYAL_CHARGE:'Embestida Real',KING_STOMP:'Pisotón del Rey',ABYSS_SPEAR:'Lanza Abisal',VOID_RIFT:'Grieta del Vacío',SPECTRAL_SHIFT:'Desplazamiento Espectral',SUMMON_SHADOWS:'Invocación de Sombras',PHASE:'Cambio de fase'};
