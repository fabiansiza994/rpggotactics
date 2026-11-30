import {PREMIUM2_RECIPES,PREMIUM2_ARROWS} from './premium2Recipes';
/** Cosmetic pace only. Server deadlines, turn clocks and combat rules never read this. */
export const PREMIUM2_PACE={effect:1500,birth:1700,contact:1100,link:1650,residue:1950,trap:1400} as const;
const keys=new Set([...Object.keys(PREMIUM2_RECIPES),...PREMIUM2_ARROWS,'archer_arrow']);
export function premium2Timing(key:string){
 if(key==='glacial_storm'||!keys.has(key))return null;
 const arrow=PREMIUM2_ARROWS.has(key)||key==='archer_arrow';
 return {cast:key==='forbidden_bond'?650:520,
  travel:arrow?400:0,
  aftermath:arrow?1350:1850,read:300};
}
