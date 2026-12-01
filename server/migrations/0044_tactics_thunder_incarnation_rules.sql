-- Local preparation only: register new Story admission while keeping every historical engine.
INSERT OR IGNORE INTO tactics_story_rule_versions(engine) VALUES('thunder-incarnation-2');
UPDATE tactics_story_rule_transition SET phase='SEALED' WHERE id=1;
UPDATE tactics_story_rule_transition SET engine='thunder-incarnation-2' WHERE id=1 AND phase='SEALED';
UPDATE tactics_story_rule_transition SET phase='ACTIVE' WHERE id=1 AND engine='thunder-incarnation-2';
