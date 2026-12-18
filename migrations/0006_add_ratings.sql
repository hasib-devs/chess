-- 1. Create user_ratings table
CREATE TABLE IF NOT EXISTS user_ratings (
  user_id INTEGER NOT NULL REFERENCES users(id),
  pool_key TEXT NOT NULL,
  rating REAL NOT NULL DEFAULT 1500,
  rd REAL NOT NULL DEFAULT 350,
  volatility REAL NOT NULL DEFAULT 0.06,
  games_played INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, pool_key)
);

-- 2. Add rating audit columns to games
ALTER TABLE games ADD COLUMN IF NOT EXISTS rated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN IF NOT EXISTS rating_pool TEXT;
ALTER TABLE games ADD COLUMN IF NOT EXISTS white_rating_before REAL;
ALTER TABLE games ADD COLUMN IF NOT EXISTS black_rating_before REAL;
ALTER TABLE games ADD COLUMN IF NOT EXISTS white_rating_after REAL;
ALTER TABLE games ADD COLUMN IF NOT EXISTS black_rating_after REAL;
ALTER TABLE games ADD COLUMN IF NOT EXISTS white_rating_delta INTEGER;
ALTER TABLE games ADD COLUMN IF NOT EXISTS black_rating_delta INTEGER;

-- 3. Note: no backfill needed for existing games; new games set on creation.
