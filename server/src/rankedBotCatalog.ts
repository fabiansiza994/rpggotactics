import {isStandardBotChampion} from '../../src/game/ai/bot-champions';
import { releasedContent } from "./ritualRelease";
import { championAllowed } from "./warriorRelease";
import type { GameContent } from "../../src/game";
import type { Env } from "./db";
/** Flags are PUBLIC flags only: never honor an account-specific QA entitlement for a bot. */
export function rankedBotCatalog(content: GameContent, env: Env): GameContent {
  const released = releasedContent(content, {
    ...env,
    ARCHER_QA: "0",
    SHAPESHIFTER_QA: "0",
  });
  const cards = Object.fromEntries(
    Object.entries(released.cards).filter(
      ([, c]) =>
        (!c.heroId ||
          (isStandardBotChampion(c.heroId) && championAllowed(c.heroId,env,""))) &&
        (!c.expansion ||
          released.releasedExpansions?.includes(c.expansion) ||
          // Authored Archer starter only: do not publish its whole QA/core expansion.
          (c.heroId === 'archer' && c.expansion === 'archer_core' && env.ARCHER_ENABLED === '1' &&
            released.heroes.archer?.deck.some(e=>e.cardId===c.id)) ||
          (c.heroId === "shapeshifter" &&
            env.SHAPESHIFTER_ENABLED === "1" &&
            released.heroes.shapeshifter?.starterCollection?.some(
              (e) => e.cardId === c.id,
            ))) &&
        !c.tags.some((t) =>
          ["nature", "qa", "experimental", "prototype"].includes(
            t.toLowerCase(),
          ),
        ) &&
        (c.acquisition?.source !== "RANKED_PREMIUM" ||
          env.RANKED_PREMIUM_ENABLED === "1") &&
        (c.acquisition?.source !== "RANKED_TRACK" ||
          env.RANKED_PRESEASON_ENABLED === "1"),
    ),
  );
  const heroes = Object.fromEntries(
    Object.entries(released.heroes).filter(
      ([id]) =>
        isStandardBotChampion(id) &&
        championAllowed(id, env, ""),
    ),
  );
  return { ...released, cards, heroes };
}
