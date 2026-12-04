-- Additive admission version; historical encounters keep their admitted values.
INSERT OR IGNORE INTO tactics_story_rule_versions(engine) VALUES('thunder-balance-1');
UPDATE tactics_story_rule_transition SET phase='SEALED' WHERE id=1;
UPDATE tactics_story_rule_transition SET engine='thunder-balance-1' WHERE id=1 AND phase='SEALED';
UPDATE tactics_story_rule_transition SET phase='ACTIVE' WHERE id=1 AND engine='thunder-balance-1';
