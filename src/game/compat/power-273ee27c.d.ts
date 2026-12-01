import type{GameEngine,PlayerProfile,RunState,DeckEntry}from'../index';
export const POWER_RULES:'arcane-power-1';
export function powerBattle(profile:PlayerProfile,run:RunState,seed:number):GameEngine;
export function powerDeck(profile:PlayerProfile,run:RunState):DeckEntry[];
export function powerVerify(profile:PlayerProfile,run:RunState,proof:unknown):{ok:true}|{ok:false;error:string};
export function powerSettle(profile:PlayerProfile,run:RunState,id:string,rewardContent?:import('../domain/content').GameContent):import('../run/run').VictoryResult;
export function powerCanonicalProof(proof:unknown):string|null;
