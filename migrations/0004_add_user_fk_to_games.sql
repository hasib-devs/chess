-- migrations/0004_add_user_fk_to_games.sql
ALTER TABLE games ADD COLUMN white_user_id INTEGER REFERENCES users(id);
ALTER TABLE games ADD COLUMN black_user_id INTEGER REFERENCES users(id);
CREATE INDEX idx_games_white_user ON games(white_user_id);
CREATE INDEX idx_games_black_user ON games(black_user_id);