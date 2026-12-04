import {ANCESTRAL_V2_ROWS} from './ancestralV2Recipe';
import {ANCESTRAL_VFX_ROWS} from './ancestralRecipe';
import {premium2Timing} from './premium2Timing';
import {DARK_LIGHT_CARD_ART} from '../assets/darkLightArt';
import {HAMMER_TIMING} from './thunderHammerRecipe';
import { isThunderAddition } from './thunderExpansionRecipe';
import { PULSE_TIMING } from './paralyzingPulseRecipe';
import { isThunderPremium, THUNDER_TIMING } from './thunderRecipe';
/** Presentation-only budgets. Never used to resolve authoritative commands. */
export type ResolutionFamily = 'fire' | 'ice' | 'arcane' | 'barrier' | 'movement' | 'push' | 'summon' | 'ritual';
export interface ResolutionProfile {
  family: ResolutionFamily;
  cast: number;
  travel: number;
  aftermath: number;
  read: number;
}
export const RESOLUTION_PROFILES: Record<ResolutionFamily, ResolutionProfile> = {
  fire: { family: 'fire', cast: 240, travel: 320, aftermath: 300, read: 200 },
  ice: { family: 'ice', cast: 250, travel: 0, aftermath: 420, read: 210 },
  arcane: { family: 'arcane', cast: 240, travel: 0, aftermath: 340, read: 220 },
  barrier: { family: 'barrier', cast: 220, travel: 0, aftermath: 380, read: 220 },
  movement: { family: 'movement', cast: 200, travel: 0, aftermath: 350, read: 220 },
  push: { family: 'push', cast: 220, travel: 100, aftermath: 380, read: 200 },
  summon: { family: 'summon', cast: 360, travel: 0, aftermath: 850, read: 240 },
  ritual: { family: 'ritual', cast: 450, travel: 0, aftermath: 1500, read: 450 },
};
const FAMILIES: Record<string, ResolutionFamily> = {
  fireball: 'fire', flame_tile: 'fire', magma_fissure: 'fire',
  frost_nova: 'ice', ice_wall: 'ice', glacial_field: 'ice',
  barrier: 'barrier', blink: 'movement', phase_step: 'movement', mirror_step: 'movement',
  force_push: 'push', repulse: 'push',
};
export function resolutionProfile(key: string, summon = false): ResolutionProfile {
  const family = summon || key.startsWith('summon_') ? 'summon' : FAMILIES[key] ?? 'arcane';
  const base = RESOLUTION_PROFILES[family];
  if(key==='thunder_incarnation')return {...base,cast:650,travel:0,aftermath:750,read:150};
  if(key==='arcane_burst')return {...base,cast:520,aftermath:1250,read:250};
  if(ANCESTRAL_V2_ROWS[key]!==undefined)return {...base,cast:650,aftermath:1500,read:240};
  if(ANCESTRAL_VFX_ROWS[key]!==undefined)return {...base,cast:650,aftermath:1400,read:220};
  const premium=premium2Timing(key);if(premium)return {...base,...premium};
  // Flat-art/projectile cards share the same phases without adding gameplay metadata.
  if (key === 'forbidden_bond') return { family: 'ritual', cast: 420, travel: 0, aftermath: 900, read: 340 }; // ~1.7 s total
  if(key==='eternal_winter_heart')return {family:'ice',cast:620,travel:220,aftermath:900,read:200};
  if(key==='avalanche')return {family:'ice',cast:500,travel:450,aftermath:900,read:200};
  if(key==='permafrost')return {family:'ice',cast:300,travel:180,aftermath:500,read:160};
  if (key==='frost_comet')return {family:'ice',cast:300,travel:520,aftermath:760,read:180};
  if (key==='frost_nova')return {family:'ice',cast:320,travel:0,aftermath:760,read:180};
  if(Object.hasOwn(DARK_LIGHT_CARD_ART,key))return {...base,cast:400,aftermath:650,read:180};
  if(key==='thunder_hammer')return {...base,...HAMMER_TIMING};
  if (isThunderAddition(key)) return {...base, cast:key==='storm_avatar'?360:260, travel:['fulminating_spear','thunder_hammer','lightning_step'].includes(key)?240:80, aftermath:480, read:180};
  if (key === 'paralyzing_pulse') return {...base, ...PULSE_TIMING};
  if (isThunderPremium(key)) return { ...base, ...THUNDER_TIMING[key] };
  if (['thunder_discharge', 'chain_lightning', 'tempest_judgment'].includes(key)) return { ...base, travel: 260 };
  return key === 'magic_missile' ? { ...base, travel: 260 } : base;
}
export function resolutionTiming(key: string, reduced: boolean, summon = false) {
  const profile = resolutionProfile(key, summon);
  const cast = reduced ? 80 : profile.cast;
  const travel = reduced ? Math.min(60, profile.travel) : profile.travel;
  const aftermath = reduced && key!=='storm_crown' ? 160 : profile.aftermath;
  const read = reduced ? 160 : profile.read;
  return { ...profile, cast, travel, aftermath, read, total: cast + travel + aftermath + read };
}
