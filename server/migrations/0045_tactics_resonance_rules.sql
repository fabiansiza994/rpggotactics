-- Local only: new admissions; never rewrite historical encounters.
INSERT OR IGNORE INTO tactics_story_rule_versions(engine) VALUES('resonance-tower-1');
UPDATE tactics_story_rule_transition SET phase='SEALED' WHERE id=1;
UPDATE tactics_story_rule_transition SET engine='resonance-tower-1' WHERE id=1 AND phase='SEALED';
UPDATE tactics_story_rule_transition SET phase='ACTIVE' WHERE id=1 AND engine='resonance-tower-1';
