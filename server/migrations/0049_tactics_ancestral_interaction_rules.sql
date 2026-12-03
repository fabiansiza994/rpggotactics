-- Prepared locally only; new admissions preserve all historical rules.
INSERT OR IGNORE INTO tactics_story_rule_versions(engine) VALUES('ancestral-interaction-1');
UPDATE tactics_story_rule_transition SET phase='SEALED' WHERE id=1;
UPDATE tactics_story_rule_transition SET engine='ancestral-interaction-1' WHERE id=1 AND phase='SEALED';
UPDATE tactics_story_rule_transition SET phase='ACTIVE' WHERE id=1 AND engine='ancestral-interaction-1';
