-- Prepared locally only; new admissions preserve all historical rules.
INSERT OR IGNORE INTO tactics_story_rule_versions(engine) VALUES('ancestral-secrets-2');
UPDATE tactics_story_rule_transition SET phase='SEALED' WHERE id=1;
UPDATE tactics_story_rule_transition SET engine='ancestral-secrets-2' WHERE id=1 AND phase='SEALED';
UPDATE tactics_story_rule_transition SET phase='ACTIVE' WHERE id=1 AND engine='ancestral-secrets-2';
