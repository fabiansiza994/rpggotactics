import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { memoryD1 } from "./support/d1";
it("0044 registers only the new engine through the existing fence and preserves historical rows", () => {
  const db = memoryD1({ storyTransition: true, storyVersioning: true });
  db.sql.exec(
    readFileSync(
      "server/migrations/0043_tactics_arcane_power_rules.sql",
      "utf8",
    ),
  );
  const before = db.sql
    .prepare("SELECT COUNT(*) n FROM tactics_story_admissions")
    .get();
  db.sql.exec(
    readFileSync(
      "server/migrations/0044_tactics_thunder_incarnation_rules.sql",
      "utf8",
    ),
  );
  expect(
    db.sql
      .prepare(
        "SELECT engine,phase FROM tactics_story_rule_transition WHERE id=1",
      )
      .get(),
  ).toMatchObject({ engine: "thunder-incarnation-2", phase: "ACTIVE" });
  expect(
    db.sql
      .prepare("SELECT engine FROM tactics_story_rule_versions WHERE engine=?")
      .get("arcane-power-1"),
  ).toBeTruthy();
  expect(
    db.sql.prepare("SELECT COUNT(*) n FROM tactics_story_admissions").get(),
  ).toEqual(before);
  db.sql.close();
});
