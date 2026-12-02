-- Additive only. Cancel/requeue must reuse the same server-owned allocation until a valid result.
CREATE TABLE IF NOT EXISTS tactics_ranked_ai_allocations (
 user_id INTEGER PRIMARY KEY REFERENCES users(id),
 selection_id TEXT NOT NULL UNIQUE,
 roll INTEGER NOT NULL CHECK(roll>=0 AND roll<10000),
 boss_id TEXT CHECK(boss_id IN ('ogre_king','abyss_phantom')),
 created_at INTEGER NOT NULL
);
