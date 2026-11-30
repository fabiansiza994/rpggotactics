-- Required only for the new Story admission rule identifier. Historical encounters stay pinned.
-- Run during maintenance: retain the existing writer fence and phase guards unchanged.
INSERT OR IGNORE INTO tactics_story_rule_versions(engine) VALUES('arcane-power-1');
UPDATE tactics_story_rule_transition SET phase='SEALED' WHERE id=1;
UPDATE tactics_story_rule_transition SET engine='arcane-power-1' WHERE id=1 AND phase='SEALED';
UPDATE tactics_story_rule_transition SET phase='ACTIVE' WHERE id=1 AND engine='arcane-power-1';
