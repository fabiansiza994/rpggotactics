import type { D1Database, Env } from "./db";
import type { BotIdentity } from "../../src/game/ai/ranked-bot-policy";
import { BOT_POLICY } from "../../src/game/ai/ranked-bot-policy";
import {
  BOSS_IDS,
  bossDefinition,
  isBossId,
  LEGENDARY_PROTOCOL,
} from "../../src/game/legendary/definitions";
export const legendaryEnabled = (env: Env, protocol?: string) =>
  env.RANKED_LEGENDARY_ENABLED === "1" && protocol === LEGENDARY_PROTOCOL;
export const legendaryRoll = (roll: number) => roll >= 0 && roll < 1000;
/** INSERT OR IGNORE + read makes simultaneous retries share one allocation; cancelling never deletes it.
 * No client seed, boss id, reward, or random override is accepted. Only called after human pairing. */
export async function legendaryAssignment(
  db: D1Database,
  userId: number,
  bot: BotIdentity,
  now: number,
): Promise<BotIdentity> {
  const n = crypto.getRandomValues(new Uint32Array(2)),
    roll = Math.floor((n[0]! / 4294967296) * 10000),
    bossId = BOSS_IDS[Math.floor((n[1]! / 4294967296) * 2)]!;
  await db
    .prepare(
      "INSERT OR IGNORE INTO tactics_ranked_ai_allocations(user_id,selection_id,roll,boss_id,created_at) VALUES(?,?,?,?,?)",
    )
    .bind(userId, crypto.randomUUID(), roll, bossId, now)
    .run();
  const a = await db
    .prepare(
      "SELECT selection_id,roll,boss_id FROM tactics_ranked_ai_allocations WHERE user_id=?",
    )
    .bind(userId)
    .first<{ selection_id: string; roll: number; boss_id: string }>();
  if (!a) throw Error("LEGENDARY_ALLOCATION_UNAVAILABLE");
  const base = { ...bot, selectionId: a.selection_id };
  if (!legendaryRoll(a.roll)) return base;
  if (!isBossId(a.boss_id)) throw Error("INVALID_LEGENDARY_ALLOCATION");
  return {
    ...base,
    legendaryBoss: a.boss_id,
    heroId: a.boss_id,
    name: bossDefinition(a.boss_id).name,
    deckVersion: LEGENDARY_PROTOCOL,
  };
}
export const legendaryRewardPolicy = () => ({
  ...BOT_POLICY,
  winRp: 14,
  lossRp: 0,
  abandonRp: 0,
});
