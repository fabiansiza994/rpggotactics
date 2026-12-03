import type { CardDefinition } from "../domain/cards/card";
export const RESONANCE_TOWER: CardDefinition = {
  id: "resonance_tower",
  ritualCard:true,
  ritualMemberships:[{groupId:"resonance-network",groupName:"Red de Resonancia",role:"BOTH",requiredCopies:4}],
  name: "Torre de Resonancia",
  heroId: "mage",
  rarity: "LEGENDARY",
  maxCopies: 4,
  cost: 0,
  category: "UTILITY",
  tags: ["thunder", "arcane-construction"],
  targeting: { type: "SELF" },
  effects: [{ type: "BUILD_RESONANCE" }],
  rulesText:
    "Construye 1 torre exterior (máx. 1 por turno y 4 por batalla). Requiere energía o movimiento y consume ambos por completo. Cada copia sólo construye una vez. Al completar 4: Red de Resonancia; tus ataques de Trueno infligen +2, después del límite de Potencia, por el resto de la batalla.",
  presentation: {
    visualKey: "resonance_tower",
    element: "THUNDER",
    castAnimation: "cast",
  },
};
