-- Arcane Map Builder 1.0: player-authored arenas. Additive only (two new tables, no existing table
-- touched). Revisions are immutable rows: a match freezes `map_id@revision`, so later edits or a
-- (logical) delete never change an admitted match or its history. Bodies are the strict, validated
-- v1 JSON (<= 4 KB); no scripts, URLs, legends or stats can be stored.
CREATE TABLE IF NOT EXISTS tactics_custom_maps (
  id TEXT PRIMARY KEY,
  owner_id INTEGER NOT NULL,
  -- Unpredictable read/use/duplicate code; never grants edit rights.
  share_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'READY')),
  current_revision INTEGER NOT NULL CHECK (current_revision >= 1),
  -- Provenance of duplicates/imports (informational; the copy is fully independent).
  source_map_id TEXT,
  source_revision INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS tactics_custom_maps_owner ON tactics_custom_maps (owner_id, deleted_at, updated_at);
CREATE INDEX IF NOT EXISTS tactics_custom_maps_owner_created ON tactics_custom_maps (owner_id, created_at);

CREATE TABLE IF NOT EXISTS tactics_custom_map_revisions (
  map_id TEXT NOT NULL REFERENCES tactics_custom_maps (id),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  owner_id INTEGER NOT NULL,
  schema_version INTEGER NOT NULL,
  body TEXT NOT NULL CHECK (length(body) <= 4096),
  body_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'READY')),
  created_at INTEGER NOT NULL,
  -- The PK is the optimistic-concurrency guard: two saves on the same base revision cannot both win.
  PRIMARY KEY (map_id, revision)
);
CREATE INDEX IF NOT EXISTS tactics_custom_map_revisions_owner ON tactics_custom_map_revisions (owner_id, created_at);

-- Revision retention: a room records the exact custom revision it froze (NULL = official arena),
-- so pruning never removes a revision a room, match or invite still names.
ALTER TABLE tactics_pvp_rooms ADD COLUMN map_ref TEXT;
CREATE INDEX IF NOT EXISTS tactics_pvp_rooms_map_ref ON tactics_pvp_rooms (map_ref);
CREATE INDEX IF NOT EXISTS tactics_pvp_matches_custom_map ON tactics_pvp_matches (map_id);
CREATE INDEX IF NOT EXISTS tactics_pvp_invites_custom_map ON tactics_pvp_invites (map_id);
