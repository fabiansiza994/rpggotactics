import type { GameState } from "../state";
import type { Unit } from "../entities/unit";
export function incarnationActive(
  state: Pick<GameState, "thunderIncarnationRules"> &
    Partial<Pick<GameState, "units">>,
  unit: Unit,
) {
  return (
    state.thunderIncarnationRules === 2 &&
    unit.hp > 0 &&
    (!state.units || state.units.some((u) => u.id === unit.id && u.hp > 0)) &&
    unit.statuses.some((s) => s.id === "THUNDER_INCARNATION" && s.turnsLeft > 0)
  );
}
/** Non-stacking, champion-local electrical bonus. Existing attack cap consumes it once. */
export const incarnationBlessing = (
  state: Pick<GameState, "thunderIncarnationRules"> &
    Partial<Pick<GameState, "units">>,
  unit: Unit,
) => (incarnationActive(state, unit) ? 2 : 0);

import type { GameContent } from "../content";
const legacyText =
  "Durante 3 turnos propios, contando este: la primera carta eléctrica cuesta 1 menos (mínimo 0); cada carta eléctrica válida resuelta otorga +1 PM para este turno. Tras una de ellas puedes usar Desplazamiento eléctrico una vez por turno a una casilla libre adyacente. No se acumula. Expira al inicio de tu cuarto turno.";
export function incarnationContent(
  state: Pick<GameState, "thunderIncarnationRules" | "thunderBalanceRules">,
  content: GameContent,
): GameContent {
  content = thunderBalanceContent(state, content);
  if (state.thunderIncarnationRules === 2 || !content.cards.thunder_incarnation)
    return content;
  return {
    ...content,
    cards: {
      ...content.cards,
      thunder_incarnation: {
        ...content.cards.thunder_incarnation,
        rulesText: legacyText,
      },
    },
  };
}

/** Old admissions retain their original card values, including after reconnect. */
export function thunderBalanceContent(state: Pick<GameState, "thunderBalanceRules">, content: GameContent): GameContent {
  if (state.thunderBalanceRules === 1) return content;
  const incarnation = content.cards.thunder_incarnation, orb = content.cards.storm_orb;
  return {...content, thunderBalanceRules: undefined, cards: {...content.cards,
    ...(incarnation ? {thunder_incarnation: {...incarnation,
      effects: incarnation.effects.map(e => e.type === 'APPLY_STATUS' && e.status === 'THUNDER_INCARNATION' ? {...e, duration:3} : e),
      rulesText: incarnation.rulesText.replace('Durante 7 turnos propios','Durante 3 turnos propios').replace('octavo turno','cuarto turno'),
    }} : {}),
    ...(orb ? {storm_orb: {...orb,
      effects: orb.effects.map(e => e.type === 'PLACE_GLYPH' && e.glyphId === 'thunder_orb' ? {...e, damage:1} : e),
      rulesText: orb.rulesText.replace('turnos inflige 2 de daño','turnos inflige 1 de daño'),
    }} : {}),
  }};
}
