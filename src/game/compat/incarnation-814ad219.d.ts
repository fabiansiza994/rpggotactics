import type{GameEngine,PlayerProfile,RunState,DeckEntry}from'../index';
export const POWER_RULES:'arcane-incarnation-1';
export function incarnationBattle(profile:PlayerProfile,run:RunState,seed:number):GameEngine;
export function incarnationDeck(profile:PlayerProfile,run:RunState):DeckEntry[];
export function incarnationVerify(profile:PlayerProfile,run:RunState,proof:unknown):{ok:true}|{ok:false;error:string};
export function incarnationSettle(profile:PlayerProfile,run:RunState,id:string,rewardContent?:import('../domain/content').GameContent):import('../run/run').VictoryResult;
export function incarnationCanonicalProof(proof:unknown):string|null;
