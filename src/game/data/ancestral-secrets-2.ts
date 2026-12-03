import type { CardDefinition, TargetingDef } from "../domain/cards/card";
import type { AncestralAction } from "../domain/rituals/ancestral-types";
const own: TargetingDef = { type: "SELF" };
const ritual = (unitFilter: "ALLY" | "ENEMY"): TargetingDef => ({
  type: "UNIT",
  range: 99,
  unitFilter,
  ancestralTarget: "RITUAL",
});
const card = (
  id: string,
  name: string,
  rarity: CardDefinition["rarity"],
  cost: number,
  action: AncestralAction | undefined,
  rulesText: string,
  targeting: TargetingDef = own,
  maxCopies = 2,
): CardDefinition => ({
  id,
  name,
  rarity,
  cost,
  maxCopies,
  ancestralAction: action,
  category:
    action === "USURP" || action === "CURSE"
      ? "CONTROL"
      : action === "BLESSING" || action === "VITALITY"
        ? "DEFENSE"
        : "UTILITY",
  tags: [
    "ancestral",
    ...(action === "SHADOW" || action === "ANUBIS"
      ? ["ritual"]
      : ["ritual-support"]),
  ],
  expansion: "ancestral_secrets",
  rulesText,
  targeting,
  effects: [],
  presentation: {
    visualKey: id,
    element: action === "CURSE" ? "NATURE" : "ARCANE",
    castAnimation: "cast_support",
  },
});
export const ANCESTRAL_V2_CARDS: CardDefinition[] = [
  {
    ...card(
      "spectral_shadow",
      "Sombra Espectral",
      "LEGENDARY",
      4,
      "SHADOW",
      "Copia una invocación aliada o enemiga en una casilla libre. La sombra tiene la mitad de sus HP actuales redondeada hacia arriba, capacidad0 y un vínculo que comparte el HP perdido por daño. No copia sombras ni unidades ya vinculadas.",
      {
        type: "UNIT",
        range: 99,
        unitFilter: "ANY",
        ancestralTarget: "COPYABLE",
      },
    ),
    ritualCard: true,
    ritualMemberships: [
      { groupId: "spectral-rite", groupName: "Rito Espectral", role: "RITUAL" },
    ],
  },
  {
    ...card(
      "ritual_essence",
      "Esencia del Ritual",
      "RARE",
      0,
      undefined,
      "Material universal. Sustituye exactamente un componente de un ritual compatible, sin sustituir su carta principal ni añadir energía al coste ritual. Se consume como material; no se activa como hechizo.",
    ),
    universalRitualMaterial: true,
    ritualPiece: true,
    tags: ["ancestral", "ritual-piece", "universal-material"],
  },
  card(
    "ancestral_vitality",
    "Vitalidad Ancestral",
    "RARE",
    2,
    "VITALITY",
    "Una invocación ritual aliada obtiene +1 HP máximo y actual por cada carta de tipo Ritual en tu cementerio al resolver. Bonificación fija mientras permanezca en el campo.",
    ritual("ALLY"),
  ),
  card(
    "ancestral_fury",
    "Furia Ancestral",
    "RARE",
    3,
    "FURY",
    "Una invocación ritual aliada obtiene +1 ataque por cada carta de tipo Ritual en tu cementerio al resolver. Bonificación fija; respeta el límite de Potencia existente.",
    ritual("ALLY"),
  ),
  card(
    "ancestral_return",
    "Retorno de los Ancestros",
    "RARE",
    2,
    "RETURN",
    "Elige una invocación ritual anterior de esta batalla. Devuelve al mazo sus materiales físicos que sigan en tu cementerio, baraja, roba1 y finaliza inmediatamente tu turno. No requiere que la criatura siga viva.",
  ),
  card(
    "soul_usurpation",
    "Usurpación de Almas",
    "LEGENDARY",
    4,
    "USURP",
    "Controla un monstruo ritual enemigo durante tus cinco próximos turnos completos. Conserva sus HP y habilidades. Su capacidad queda reservada al dueño anterior y debe caber bajo tu control; después regresa si sigue vivo.",
    {
      type: "UNIT",
      range: 99,
      unitFilter: "ENEMY",
      ancestralTarget: "CONTROLLABLE",
    },
  ),
  card(
    "ancient_blood_curse",
    "Maldición de la Sangre Antigua",
    "RARE",
    3,
    "CURSE",
    "Envenena todas las invocaciones presentes, aliadas y enemigas. El veneno existente no se acumula: permanece hasta purificación, muerte o salida del campo y aplica su daño al inicio del turno de cada controlador.",
  ),
  card(
    "soul_vessel",
    "Vasija Devoralmas",
    "LEGENDARY",
    3,
    "VESSEL",
    "Coloca una vasija de8 HP, sin ataque, movimiento ni capacidad, vinculada a un ritual enemigo. Al inicio de cada turno propio absorbe1 HP real y almacena esa energía. Al destruirse daña a ambos bandos adyacentes: energía acumulada, máximo5.",
    ritual("ENEMY"),
  ),
  {
    ...card(
      "anubis_pact",
      "Pacto de Anubis",
      "LEGENDARY",
      2,
      "ANUBIS",
      "Al activar y al inicio de cada turno propio, puedes pagar1 HP para buscar un material ritual, añadirlo a tu mano y barajar. Permanece en la mano mientras pagues. Si rechazas, no puedes pagar o no quedan materiales, se descarta. Los pagos posteriores no gastan energía.",
      own,
      1,
    ),
    ritualCard: true,
    ritualMemberships: [
      {
        groupId: "anubis-covenant",
        groupName: "Pacto de Anubis",
        role: "RITUAL",
      },
    ],
  },
  card(
    "judgment_blessing",
    "Bendición del Juicio",
    "RARE",
    2,
    "BLESSING",
    "Purifica los estados negativos removibles de tus unidades aliadas y las maldiciones de las cartas de tu mano. Tu campeón obtiene2 de escudo.",
    own,
    1,
  ),
];
export const SOUL_VESSEL = {
  id: "soul_vessel",
  name: "Vasija Devoralmas",
  maxHp: 8,
  armor: 0,
  moveRange: 0,
  damage: 0,
  capacityCost: 0,
  visualKey: "soul_vessel",
  behavior: "GUARD" as const,
};
