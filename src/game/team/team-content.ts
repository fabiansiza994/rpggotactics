import type { GameContent } from '../domain/content';

/**
 * Arcane Team Battles: rules TEXT that differs in 2v2 (presentation only; no rule reads it).
 * The Sello del Silencio keeps its 1v1 contract text everywhere else.
 */
export const TEAM_SEAL_TEXT =
  'Respuesta (2v2): paga 2 energía y descarta otra carta propia para negar el eslabón superior de la cadena, incluido otro Sello. Las cadenas se resuelven en orden inverso; cada eslabón tiene 15 s. Sin devolución de costes.';

export function teamPresentationContent(content: GameContent): GameContent {
  const seal = content.cards.dark_silence_seal;
  if (!seal) return content;
  return { ...content, cards: { ...content.cards, dark_silence_seal: { ...seal, rulesText: TEAM_SEAL_TEXT } } };
}
