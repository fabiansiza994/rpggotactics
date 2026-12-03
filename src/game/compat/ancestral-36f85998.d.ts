import type{GameEngine,PlayerProfile,RunState,DeckEntry}from'../index';
export const ANCESTRAL_V1_RULES:'ancestral-support-1';
export function ancestralV1Battle(profile:PlayerProfile,run:RunState,seed:number):GameEngine;
export function ancestralV1Deck(profile:PlayerProfile,run:RunState):DeckEntry[];
export function ancestralV1Verify(profile:PlayerProfile,run:RunState,proof:unknown):{ok:true}|{ok:false;error:string};
export function ancestralV1Settle(profile:PlayerProfile,run:RunState,id:string,rewardContent?:import('../domain/content').GameContent):import('../run/run').VictoryResult;
export function ancestralV1CanonicalProof(proof:unknown):string|null;
