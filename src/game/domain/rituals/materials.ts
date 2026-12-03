import type { GameContent } from "../content";
import type { PlayerState } from "../state";
import type { RitualDef } from "./ritual";
import type { CardInstance } from "../cards/card";
/** Deterministic multiset matching. Deck-copy caps never restrict physical material consumption. */
export function ritualMaterials(
  player: Readonly<PlayerState>,
  ritual: RitualDef,
  content: GameContent,
  universal: boolean,
): CardInstance[] | null {
  const remaining = [...(player.altar ?? [])],
    used: CardInstance[] = [];
  for (const id of ritual.pieces) {
    let i = remaining.findIndex((c) => c.cardId === id);
    if (i < 0 && universal)
      i = remaining.findIndex(
        (c) => content.cards[c.cardId]?.universalRitualMaterial,
      );
    if (i < 0) return null;
    used.push(remaining.splice(i, 1)[0]!);
  }
  return used;
}
