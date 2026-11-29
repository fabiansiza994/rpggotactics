-- Arcane Team Battles 1.0: private 2v2 rooms + independent history. Additive only.
-- No reward, ranking, mastery or story table is touched: 2v2 grants nothing.

-- Registry of private 2v2 rooms (Durable Object TeamMatchRoom). `map_ref` reserves an exact
-- custom map revision (`custom:<id>@<rev>`) against retention pruning, like tactics_pvp_rooms.
CREATE TABLE IF NOT EXISTS tactics_team_rooms (
  code TEXT PRIMARY KEY,
  host INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  map_ref TEXT,
  -- Match generation (TeamMatchRoom matchId) that holds the players' reservations.
  match_id TEXT
);
CREATE INDEX IF NOT EXISTS tactics_team_rooms_host ON tactics_team_rooms (host, expires_at);
CREATE INDEX IF NOT EXISTS tactics_team_rooms_map_ref ON tactics_team_rooms (map_ref);
CREATE INDEX IF NOT EXISTS tactics_team_rooms_live ON tactics_team_rooms (started_at, finished_at);

-- Lobby/match membership (presence, "busy" checks, active-room recovery, drain counting).
CREATE TABLE IF NOT EXISTS tactics_team_room_members (
  code TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (code, user_id)
);
CREATE INDEX IF NOT EXISTS tactics_team_room_members_user ON tactics_team_room_members (user_id, joined_at);

-- Finished 2v2 matches: a SEPARATE history category, never mixed with 1v1/Ranked statistics.
CREATE TABLE IF NOT EXISTS tactics_team_matches (
  match_id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL,
  map_id TEXT NOT NULL,
  winner_team INTEGER,
  reason TEXT NOT NULL,
  rounds INTEGER NOT NULL,
  command_count INTEGER NOT NULL,
  first_seat INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tactics_team_matches_map ON tactics_team_matches (map_id);

CREATE TABLE IF NOT EXISTS tactics_team_match_players (
  match_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  seat INTEGER NOT NULL,
  team INTEGER NOT NULL,
  champion TEXT NOT NULL,
  result TEXT NOT NULL,
  final_status TEXT NOT NULL,
  finished_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, user_id)
);
CREATE INDEX IF NOT EXISTS tactics_team_match_players_user ON tactics_team_match_players (user_id, finished_at);

-- 2v2 friend invites (own table: the 1v1 invites table CHECKs its modes and old clients read it).
-- Each invite names ONE existing lobby (`room_code`) and the map it showed (`map_id`), so an
-- accept or a retried accept can only ever join that exact room on that exact map.
CREATE TABLE IF NOT EXISTS tactics_team_invites (
  invite_id TEXT PRIMARY KEY,
  from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_code TEXT NOT NULL,
  map_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  responded_at INTEGER,
  CHECK (from_user_id <> to_user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS tactics_team_invites_pending ON tactics_team_invites (from_user_id, to_user_id, room_code) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS tactics_team_invites_to ON tactics_team_invites (to_user_id, status);
CREATE INDEX IF NOT EXISTS tactics_team_invites_map ON tactics_team_invites (map_id);

-- ── Player exclusivity (P1 fix): the SAME reservation table as 1v1 / Ranked / Ranked-bot ────────
-- `tactics_match_reservations` has user_id as PRIMARY KEY: one live reservation per player, across
-- every mode. 2v2 reservations use room_code = 'team:<code>' (never equal to a 1v1 code, so the
-- 1v1 triggers/cleanups that compare or delete by room_code can never touch them) and carry the
-- match generation, so a stale cleanup of an earlier generation cannot release a newer one.
-- Additive, nullable: the Worker already in production ignores it and keeps working unchanged.
ALTER TABLE tactics_match_reservations ADD COLUMN match_id TEXT;

-- Atomic admission at match start (same pattern as tactics_match_single_start for 1v1): setting
-- started_at aborts with IN_MATCH if ANY member already holds a live reservation elsewhere or is in
-- a started 1v1/Ranked room; otherwise it reserves every member in the same statement. A D1 write
-- is one serialized SQLite transaction, so two rooms (any mode) can never both win a player.
CREATE TRIGGER IF NOT EXISTS tactics_team_single_start BEFORE UPDATE OF started_at ON tactics_team_rooms
WHEN NEW.started_at IS NOT NULL AND OLD.started_at IS NULL
BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM tactics_match_reservations r JOIN tactics_team_room_members m ON m.user_id = r.user_id
     WHERE m.code = NEW.code AND r.room_code <> 'team:' || NEW.code AND r.expires_at > NEW.started_at)
   OR EXISTS(SELECT 1 FROM tactics_pvp_rooms p JOIN tactics_team_room_members m ON (p.player_a = m.user_id OR p.player_b = m.user_id)
     WHERE m.code = NEW.code AND p.started_at IS NOT NULL AND p.finished_at IS NULL AND p.expires_at > NEW.started_at)
 THEN RAISE(ABORT, 'IN_MATCH') END;
 INSERT INTO tactics_match_reservations (user_id, room_code, kind, expires_at, match_id)
   SELECT user_id, 'team:' || NEW.code, 'HUMAN', NEW.expires_at, NEW.match_id FROM tactics_team_room_members WHERE code = NEW.code
   ON CONFLICT(user_id) DO UPDATE SET room_code = excluded.room_code, kind = excluded.kind, expires_at = excluded.expires_at, match_id = excluded.match_id;
END;

-- A cancelled preparation (started_at back to NULL) releases exactly that generation.
CREATE TRIGGER IF NOT EXISTS tactics_team_start_cancelled AFTER UPDATE OF started_at ON tactics_team_rooms
WHEN NEW.started_at IS NULL AND OLD.started_at IS NOT NULL
BEGIN DELETE FROM tactics_match_reservations WHERE room_code = 'team:' || NEW.code AND match_id IS OLD.match_id; END;

-- The finished match releases exactly its own generation (players still reserved elsewhere keep theirs).
CREATE TRIGGER IF NOT EXISTS tactics_team_release AFTER UPDATE OF finished_at ON tactics_team_rooms
WHEN NEW.finished_at IS NOT NULL
BEGIN DELETE FROM tactics_match_reservations WHERE room_code = 'team:' || NEW.code AND match_id IS NEW.match_id; END;
