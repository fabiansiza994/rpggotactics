import {ANCESTRAL_V2_CARDS} from './ancestral-secrets-2';
import type {CardDefinition} from '../domain/cards/card';
export const ANCESTRAL_EXPANSION='ancestral_secrets';
const FIRST_CARDS:CardDefinition[]=[
 {id:'rites_grimoire',name:'Grimorio de los Ritos',rarity:'COMMON',cost:1,maxCopies:2,ritualSupport:'RITUAL',rulesText:'Busca una carta de ritual en tu mazo, revélala, añádela a tu mano y baraja.'},
 {id:'arcane_compass',name:'Brújula Arcana',rarity:'COMMON',cost:1,maxCopies:2,ritualSupport:'COMPONENT',rulesText:'Busca un componente ritual en tu mazo, revélalo, añádelo a tu mano y baraja.'},
 {id:'ritual_echoes',name:'Ecos del Ritual',rarity:'RARE',cost:2,maxCopies:2,ritualSupport:'RECOVER',rulesText:'Recupera una carta de ritual o componente ritual de tu cementerio y añádela a tu mano. No recupera componentes activos.'},
 {id:'oracle_vision',name:'Visión del Oráculo',rarity:'COMMON',cost:1,maxCopies:2,ritualSupport:'ORACLE',rulesText:'Inspecciona hasta las cinco primeras cartas de tu mazo. Puedes revelar un ritual o componente y añadirlo a tu mano. Baraja el resto en tu mazo, incluso si no eliges ninguna.'},
 {id:'ceremonial_pact',name:'Pacto Ceremonial',rarity:'LEGENDARY',cost:2,maxCopies:2,ritualSupport:'PACT',rulesText:'Descarta otra carta de tu mano. Busca un ritual y un componente del mismo ritual en tu mazo, revélalos, añade ambos a tu mano y baraja. Requiere una pareja válida.'},
 {id:'ritual_resonance',name:'Resonancia Ritual',rarity:'RARE',cost:1,maxCopies:2,ritualSupport:'RESONANCE',rulesText:'Revela un ritual o componente de tu mano sin descartarlo. Busca otra carta del mismo ritual en tu mazo, revélala, añádela a tu mano y baraja. Permite otra copia del mismo componente.'},
].map(c=>({...c,category:'UTILITY',tags:['ancestral','ritual-support'],expansion:ANCESTRAL_EXPANSION,targeting:{type:'SELF'},effects:[],presentation:{visualKey:c.id,element:'ARCANE',castAnimation:'cast_support'}} as CardDefinition));

export const ANCESTRAL_CARDS:CardDefinition[]=[...FIRST_CARDS,...ANCESTRAL_V2_CARDS];
