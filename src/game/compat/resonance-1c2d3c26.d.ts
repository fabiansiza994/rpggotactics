import type{GameEngine,PlayerProfile,RunState,DeckEntry}from'../index';
export const RESONANCE_RULES:'resonance-tower-1';
export function resonanceBattle(profile:PlayerProfile,run:RunState,seed:number):GameEngine;
export function resonanceDeck(profile:PlayerProfile,run:RunState):DeckEntry[];
export function resonanceVerify(profile:PlayerProfile,run:RunState,proof:unknown):{ok:true}|{ok:false;error:string};
export function resonanceSettle(profile:PlayerProfile,run:RunState,id:string,rewardContent?:import('../domain/content').GameContent):import('../run/run').VictoryResult;
export function resonanceCanonicalProof(proof:unknown):string|null;
