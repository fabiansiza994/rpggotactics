import {thunderBalanceContent} from '../domain/combat/incarnation-state';
import {interactionV1Battle,interactionV1Deck,interactionV1Verify,interactionV1Settle,interactionV1CanonicalProof} from '../compat/interaction-3ab63c3d.js';
import {ancestralV2Battle,ancestralV2Deck,ancestralV2Verify,ancestralV2Settle,ancestralV2CanonicalProof} from '../compat/ancestral-cb54c2ac.js';
import {ancestralV1Battle,ancestralV1Deck,ancestralV1Verify,ancestralV1Settle,ancestralV1CanonicalProof} from '../compat/ancestral-36f85998.js';
import {resonanceBattle,resonanceDeck,resonanceVerify,resonanceSettle,resonanceCanonicalProof} from '../compat/resonance-1c2d3c26.js';
import {incarnationBattle,incarnationDeck,incarnationVerify,incarnationSettle,incarnationCanonicalProof} from '../compat/incarnation-814ad219.js';
import {powerBattle,powerDeck,powerVerify,powerSettle,powerCanonicalProof} from '../compat/power-273ee27c.js';
import {GameEngine as CurrentEngine} from '../engine/GameEngine';
import {campaignForRun} from '../data';
import {campaignBattleContent,verifyVictory,parseCommand,MAX_PROOF_COMMANDS} from './verify';
import {loadoutFor,loadoutDeck} from '../collection/loadout';
import {DECK_RULES} from '../data/rules';
import {currentEncounter,settleVictory} from './run';
import{universalBattle,universalDeck,universalVerify,universalSettle,universalCanonicalProof}from'../compat/universal-20261125.js';
import{legacyBattle,legacyDeck,legacyVerify,legacySettle,legacyCanonicalProof}from'../compat/pre-winter-b0e18cc8.js';
import{winterBattle,winterDeck,winterVerify,winterSettle,winterCanonicalProof}from'../compat/winter-a18c1d67.js';
import{DEFAULT_CONTENT,RITUAL_EXPANSION,PRIMORDIAL_EXPANSION,SHOWCASE_STORE_EXPANSION,ARSENAL_EXPANSION,TACTICAL_EXPANSION}from'../data';
import{FREE_CATALOG_EXPANSION}from'../data/free-catalog';
import{withArcher}from'../data/archer';
import{withShapeshifterRelease}from'../data/shapeshifter-release';
const roster=withShapeshifterRelease(withArcher(DEFAULT_CONTENT));
export const STORY_CONTENT={...roster,releasedExpansions:[...new Set([...roster.releasedExpansions??[],RITUAL_EXPANSION,PRIMORDIAL_EXPANSION,SHOWCASE_STORE_EXPANSION,ARSENAL_EXPANSION,TACTICAL_EXPANSION,FREE_CATALOG_EXPANSION])]};
import type{GameEngine}from'../engine/GameEngine';
import type{RunState}from'./run';
import type{GameContent}from'../domain/content';
import type{PlayerProfile}from'../collection/profile';
export const STORY_RULES_CURRENT='thunder-balance-1';
const previousBalanceContent=thunderBalanceContent({},STORY_CONTENT);
export type StoryRules='ancestral-ritual-fix-1'|'pre-winter-b0e18cc8'|'winter-dominion-1'|'universal-cards-1'|'arcane-power-1'|'thunder-incarnation-2'|'resonance-tower-1'|'ancestral-support-1'|'ancestral-secrets-2'|'ancestral-interaction-1'|typeof STORY_RULES_CURRENT;
export function isStoryRules(id:unknown):id is StoryRules{return id==='ancestral-ritual-fix-1'||id==='ancestral-interaction-1'||id==='ancestral-secrets-2'||id==='ancestral-support-1'||id==='resonance-tower-1'||id==='thunder-incarnation-2'||id==='arcane-power-1'||id==='pre-winter-b0e18cc8'||id==='winter-dominion-1'||id==='universal-cards-1'||id===STORY_RULES_CURRENT;}
export function storyBattle(id:StoryRules,profile:PlayerProfile,run:RunState,seed:number):GameEngine{
 switch(id){case'pre-winter-b0e18cc8':return legacyBattle(profile,run,seed);case'winter-dominion-1':return winterBattle(profile,run,seed);case'universal-cards-1':return universalBattle(profile,run,seed);case'arcane-power-1':return powerBattle(profile,run,seed);case'thunder-incarnation-2':return incarnationBattle(profile,run,seed);case'resonance-tower-1':return resonanceBattle(profile,run,seed);case'ancestral-support-1':return ancestralV1Battle(profile,run,seed);case'ancestral-secrets-2':return ancestralV2Battle(profile,run,seed);case'ancestral-interaction-1':return interactionV1Battle(profile,run,seed);case'ancestral-ritual-fix-1':return new CurrentEngine(currentEncounter(campaignForRun(run),run),campaignBattleContent(previousBalanceContent,profile,run,DECK_RULES),seed);case STORY_RULES_CURRENT:return new CurrentEngine(currentEncounter(campaignForRun(run),run),campaignBattleContent(STORY_CONTENT,profile,run,DECK_RULES),seed);default:throw Error('Unknown Story rules');}
}
export function storyDeck(id:StoryRules,profile:PlayerProfile,run:RunState){switch(id){case'pre-winter-b0e18cc8':return legacyDeck(profile,run);case'winter-dominion-1':return winterDeck(profile,run);case'universal-cards-1':return universalDeck(profile,run);case'arcane-power-1':return powerDeck(profile,run);case'thunder-incarnation-2':return incarnationDeck(profile,run);case'resonance-tower-1':return resonanceDeck(profile,run);case'ancestral-support-1':return ancestralV1Deck(profile,run);case'ancestral-secrets-2':return ancestralV2Deck(profile,run);case'ancestral-interaction-1':return interactionV1Deck(profile,run);case'ancestral-ritual-fix-1':case STORY_RULES_CURRENT:return loadoutDeck(profile,loadoutFor(profile,run.heroId,STORY_CONTENT),STORY_CONTENT,DECK_RULES).cards;default:throw Error('Unknown Story rules');}}
export function storyVerify(id:StoryRules,profile:PlayerProfile,run:RunState,proof:unknown){switch(id){case'pre-winter-b0e18cc8':return legacyVerify(profile,run,proof);case'winter-dominion-1':return winterVerify(profile,run,proof);case'universal-cards-1':return universalVerify(profile,run,proof);case'arcane-power-1':return powerVerify(profile,run,proof);case'thunder-incarnation-2':return incarnationVerify(profile,run,proof);case'resonance-tower-1':return resonanceVerify(profile,run,proof);case'ancestral-support-1':return ancestralV1Verify(profile,run,proof);case'ancestral-secrets-2':return ancestralV2Verify(profile,run,proof);case'ancestral-interaction-1':return interactionV1Verify(profile,run,proof);case'ancestral-ritual-fix-1':return verifyVictory(campaignForRun(run),previousBalanceContent,profile,run,proof,DECK_RULES);case STORY_RULES_CURRENT:return verifyVictory(campaignForRun(run),STORY_CONTENT,profile,run,proof,DECK_RULES);default:throw Error('Unknown Story rules');}}
export function storySettle(id:StoryRules,profile:PlayerProfile,run:RunState,currentRewardContent:GameContent=STORY_CONTENT){switch(id){case'pre-winter-b0e18cc8':return legacySettle(profile,run,run.currentEncounterId);case'winter-dominion-1':return winterSettle(profile,run,run.currentEncounterId);case'universal-cards-1':return universalSettle(profile,run,run.currentEncounterId,currentRewardContent);case'arcane-power-1':return powerSettle(profile,run,run.currentEncounterId,currentRewardContent);case'thunder-incarnation-2':return incarnationSettle(profile,run,run.currentEncounterId,currentRewardContent);case'resonance-tower-1':return resonanceSettle(profile,run,run.currentEncounterId,currentRewardContent);case'ancestral-support-1':return ancestralV1Settle(profile,run,run.currentEncounterId,currentRewardContent);case'ancestral-secrets-2':return ancestralV2Settle(profile,run,run.currentEncounterId,currentRewardContent);case'ancestral-interaction-1':return interactionV1Settle(profile,run,run.currentEncounterId,currentRewardContent);case'ancestral-ritual-fix-1':case STORY_RULES_CURRENT:return settleVictory(campaignForRun(run),currentRewardContent,profile,run,run.currentEncounterId,DECK_RULES);default:throw Error('Unknown Story rules');}}
export function storyCanonicalProof(id:StoryRules,value:unknown):string|null{
 if(id==='ancestral-interaction-1')return interactionV1CanonicalProof(value);
 if(id==='ancestral-secrets-2')return ancestralV2CanonicalProof(value);
 if(id==='ancestral-support-1')return ancestralV1CanonicalProof(value);
 if(id==='ancestral-ritual-fix-1'||id===STORY_RULES_CURRENT){if(!value||typeof value!=='object')return null;const p=value as {encounterId?:unknown;seed?:unknown;commands?:unknown};if(typeof p.encounterId!=='string'||typeof p.seed!=='number'||!Number.isInteger(p.seed)||!Array.isArray(p.commands)||p.commands.length>MAX_PROOF_COMMANDS)return null;const commands=p.commands.map(parseCommand);return commands.some(c=>c===null)?null:JSON.stringify({encounterId:p.encounterId,seed:p.seed>>>0,commands});}
 if(id==='resonance-tower-1')return resonanceCanonicalProof(value);if(id==='thunder-incarnation-2')return incarnationCanonicalProof(value);if(id==='arcane-power-1')return powerCanonicalProof(value);if(id==='pre-winter-b0e18cc8')return legacyCanonicalProof(value);if(id==='winter-dominion-1')return winterCanonicalProof(value);if(id==='universal-cards-1')return universalCanonicalProof(value);throw Error('Unknown Story rules');
}
