-- migrations/0005_add_increment_ms.sql
ALTER TABLE games ADD COLUMN increment_ms INTEGER NOT NULL DEFAULT 0;