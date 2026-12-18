-- migrations/0001_create_games_table.sql
CREATE TABLE games (
  id TEXT PRIMARY KEY,
  white_player_id TEXT NOT NULL,
  black_player_id TEXT NOT NULL,
  time_control_ms INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting','active','finished')),
  result TEXT CHECK (result IN ('white','black','draw','abandoned')),
  fen TEXT NOT NULL,
  pgn TEXT,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX idx_games_created_at ON games(created_at DESC);