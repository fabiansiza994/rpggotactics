import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { memoryD1, addAccount } from "./support/d1";
import {
  legendaryAssignment,
  legendaryRoll,
  legendaryRewardPolicy,
  legendaryEnabled,
} from "../server/src/rankedLegendary";
import {
  botIdentity,
  publicBotIdentity,
} from "../src/game/ai/ranked-bot-policy";
import { botSettlementStatements } from "../server/src/rankedBots";
import { LEGENDARY_PROTOCOL } from "../src/game/legendary/definitions";
function setup() {
  const db = memoryD1({ bots: true });
  db.sql.exec(
    readFileSync(
      new URL(
        "../server/migrations/0046_tactics_ranked_legendary.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const { id } = addAccount(db, "legendary_qa");
  return { db, id };
}
describe("legendary server assignment and settlement", () => {
  it("exact10percent boundary applies to IA allocations only", () => {
    let n = 0;
    for (let i = 0; i < 10000; i++) n += Number(legendaryRoll(i));
    expect(n).toBe(1000);
    expect(legendaryRoll(1000)).toBe(false);
    expect(legendaryRoll(-1)).toBe(false);
  });
  it("requires both feature authorization and compatible protocol", () => {
    expect(legendaryEnabled({} as never, LEGENDARY_PROTOCOL)).toBe(false);
    expect(legendaryEnabled({ RANKED_LEGENDARY_ENABLED: "1" } as never)).toBe(
      false,
    );
    expect(
      legendaryEnabled(
        { RANKED_LEGENDARY_ENABLED: "1" } as never,
        LEGENDARY_PROTOCOL,
      ),
    ).toBe(true);
  });
  for (const boss of ["ogre_king", "abyss_phantom"])
    it(
      "server selects " + boss + " and cancellation/retry cannot reroll",
      async () => {
        const { db, id } = setup();
        db.sql
          .prepare(
            "INSERT INTO tactics_ranked_ai_allocations VALUES(?,?,?,?,?)",
          )
          .run(id, "stable", 999, boss, 1);
        const a = await legendaryAssignment(db, id, botIdentity("a", 0, 7), 2),
          b = await legendaryAssignment(db, id, botIdentity("b", 0, 88), 9999);
        expect(a.legendaryBoss).toBe(boss);
        expect(b.legendaryBoss).toBe(boss);
        expect(a.selectionId).toBe(b.selectionId);
        expect(publicBotIdentity(a)).not.toHaveProperty("seed");
        expect(publicBotIdentity(a)).not.toHaveProperty("selectionId");
        expect(publicBotIdentity(a)).not.toHaveProperty("personality");
      },
    );
  it("concurrent allocation requests share one persisted lottery result", async () => {
    const { db, id } = setup();
    const r = await Promise.all(
      Array.from({ length: 5 }, () =>
        legendaryAssignment(db, id, botIdentity("a", 0, 7), 2),
      ),
    );
    expect(new Set(r.map((x) => x.selectionId)).size).toBe(1);
    expect(
      db.sql
        .prepare("SELECT count(*) AS n FROM tactics_ranked_ai_allocations")
        .get()!.n,
    ).toBe(1);
  });
  it("normal IA result also remains sticky until completion", async () => {
    const { db, id } = setup();
    db.sql
      .prepare("INSERT INTO tactics_ranked_ai_allocations VALUES(?,?,?,?,?)")
      .run(id, "normal", 1000, "ogre_king", 1);
    expect(
      (await legendaryAssignment(db, id, botIdentity("a", 0, 7), 2))
        .legendaryBoss,
    ).toBeUndefined();
  });
  it("bonus14 is40percent above normal IA and below human20; losses/abandon grant no RP", () => {
    const p = legendaryRewardPolicy();
    expect(p.winRp).toBe(14);
    expect(p.lossRp).toBe(0);
    expect(p.abandonRp).toBe(0);
    expect(p.maxDailyPositiveRp).toBe(30);
    expect(p.maxDailyWins).toBe(3);
  });
  it("settlement stays exactly once and consumes only matching completed allocation", async () => {
    const { db, id } = setup(),
      bot = {
        ...botIdentity("a", 0, 7),
        legendaryBoss: "ogre_king" as const,
        selectionId: "stable",
      };
    db.sql
      .prepare("INSERT INTO tactics_ranked_ai_allocations VALUES(?,?,?,?,?)")
      .run(id, "stable", 1, "ogre_king", 1);
    db.sql
      .prepare(
        "INSERT INTO tactics_ranked_bot_encounters(match_id,user_id,room_code,bot_json,policy_json,hero_id,created_at) VALUES(?,?,?,?,?,?,?)",
      )
      .run("m", id, "CODE", JSON.stringify(bot), "{}", "mage", 1);
    const m = {
      matchId: "m",
      userId: id,
      heroId: "mage",
      bot,
      outcome: "WIN" as const,
      now: 1800000000000,
      valid: true,
      policy: legendaryRewardPolicy(),
    };
    await db.batch(botSettlementStatements(db, m));
    await db.batch(botSettlementStatements(db, m));
    expect(
      db.sql.prepare("SELECT rp_delta FROM tactics_ranked_bot_results").get()!
        .rp_delta,
    ).toBe(14);
    expect(
      db.sql
        .prepare("SELECT count(*) AS n FROM tactics_ranked_bot_results")
        .get()!.n,
    ).toBe(1);
    expect(
      db.sql
        .prepare("SELECT count(*) AS n FROM tactics_ranked_ai_allocations")
        .get()!.n,
    ).toBe(0);
  });
});
it('0046 is additive after0043/44/45 and preserves player rows and rule admission',()=>{const db=memoryD1({bots:true});const{id}=addAccount(db,'migration_qa');for(const f of ['0043_tactics_arcane_power_rules.sql','0044_tactics_thunder_incarnation_rules.sql','0045_tactics_resonance_rules.sql'])db.sql.exec(readFileSync(new URL('../server/migrations/'+f,import.meta.url),'utf8'));db.sql.prepare('INSERT INTO tactics_ranked_players(user_id,season_id,rp,updated_at) VALUES(?,?,?,?)').run(id,'preseason_0',123,1);const before=JSON.stringify([db.sql.prepare('SELECT * FROM users').all(),db.sql.prepare('SELECT * FROM tactics_ranked_players').all(),db.sql.prepare('SELECT * FROM tactics_story_rule_transition').all()]);const sql=readFileSync(new URL('../server/migrations/0046_tactics_ranked_legendary.sql',import.meta.url),'utf8');db.sql.exec(sql);db.sql.exec(sql);expect(JSON.stringify([db.sql.prepare('SELECT * FROM users').all(),db.sql.prepare('SELECT * FROM tactics_ranked_players').all(),db.sql.prepare('SELECT * FROM tactics_story_rule_transition').all()])).toBe(before);});
