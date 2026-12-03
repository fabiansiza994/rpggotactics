import type{GameEngine,PlayerProfile,RunState,DeckEntry}from'../index';
export const INTERACTION_V1_RULES:'ancestral-interaction-1';
export function interactionV1Battle(profile:PlayerProfile,run:RunState,seed:number):GameEngine;
export function interactionV1Deck(profile:PlayerProfile,run:RunState):DeckEntry[];
export function interactionV1Verify(profile:PlayerProfile,run:RunState,proof:unknown):{ok:true}|{ok:false;error:string};
export function interactionV1Settle(profile:PlayerProfile,run:RunState,id:string,rewardContent?:import('../domain/content').GameContent):import('../run/run').VictoryResult;
export function interactionV1CanonicalProof(proof:unknown):string|null;
