import type{GameEngine,PlayerProfile,RunState,DeckEntry}from'../index';
export const ANCESTRAL_V2_RULES:'ancestral-secrets-2';
export function ancestralV2Battle(profile:PlayerProfile,run:RunState,seed:number):GameEngine;
export function ancestralV2Deck(profile:PlayerProfile,run:RunState):DeckEntry[];
export function ancestralV2Verify(profile:PlayerProfile,run:RunState,proof:unknown):{ok:true}|{ok:false;error:string};
export function ancestralV2Settle(profile:PlayerProfile,run:RunState,id:string,rewardContent?:import('../domain/content').GameContent):import('../run/run').VictoryResult;
export function ancestralV2CanonicalProof(proof:unknown):string|null;
