import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('Task 1: Secrets & Migration Setup', () => {
  const wranglerPath = join('/Users/hasib/Documents/Exp/chess', 'wrangler.jsonc');
  const migrationsDir = join('/Users/hasib/Documents/Exp/chess', 'migrations');

  it('secrets are declared (wrangler secret put names in secrets.d.ts)', async () => {
    const secretsPath = join('/Users/hasib/Documents/Exp/chess', 'secrets.d.ts');
    const content = readFileSync(secretsPath, 'utf-8');
    expect(content).toContain('GOOGLE_CLIENT_ID');
    expect(content).toContain('GOOGLE_CLIENT_SECRET');
    expect(content).toContain('AUTH_SECRET');
    // placeholders must not remain in wrangler.jsonc vars
    const wrangler = readFileSync(wranglerPath, 'utf-8');
    expect(wrangler).not.toContain('your-google-client-id');
    expect(wrangler).not.toContain('your-32-byte-base64-secret');
  });

  it('migrations directory has users table migration', async () => {
    const fs = require('fs');
    expect(fs.existsSync(join(migrationsDir, '0003_create_users_table.sql'))).toBe(true);
  });

  it('migrations directory has games FK migration', async () => {
    const fs = require('fs');
    expect(fs.existsSync(join(migrationsDir, '0004_add_user_fk_to_games.sql'))).toBe(true);
  });

  it('0003_create_users_table.sql has correct schema', async () => {
    const content = readFileSync(join(migrationsDir, '0003_create_users_table.sql'), 'utf-8');
    expect(content).toContain('CREATE TABLE users');
    expect(content).toContain('id INTEGER PRIMARY KEY AUTOINCREMENT');
    expect(content).toContain('google_id TEXT UNIQUE NOT NULL');
    expect(content).toContain('email TEXT UNIQUE NOT NULL');
    expect(content).toContain('name TEXT NOT NULL');
    expect(content).toContain('avatar_url TEXT');
    expect(content).toContain('created_at INTEGER NOT NULL');
    expect(content).toContain('CREATE INDEX idx_users_google_id ON users(google_id)');
    expect(content).toContain('CREATE INDEX idx_users_email ON users(email)');
  });

  it('0004_add_user_fk_to_games.sql has correct schema', async () => {
    const content = readFileSync(join(migrationsDir, '0004_add_user_fk_to_games.sql'), 'utf-8');
    expect(content).toContain('ALTER TABLE games ADD COLUMN white_user_id INTEGER REFERENCES users(id)');
    expect(content).toContain('ALTER TABLE games ADD COLUMN black_user_id INTEGER REFERENCES users(id)');
    expect(content).toContain('CREATE INDEX idx_games_white_user ON games(white_user_id)');
    expect(content).toContain('CREATE INDEX idx_games_black_user ON games(black_user_id)');
  });
});