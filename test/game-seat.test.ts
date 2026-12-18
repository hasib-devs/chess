// test/game-seat.test.ts
// The seat handle is the re-seat credential; it must never leak across games.
// Runs with a stubbed sessionStorage/window (node environment).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

function memorySessionStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  } as Storage;
}

beforeEach(() => {
  vi.stubGlobal('window', {} as any);
  vi.stubGlobal('sessionStorage', memorySessionStorage());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('game-seat handle keys', () => {
  it('scopes the key per game', async () => {
    const { playerIdKey } = await import('../app/lib/game-seat');
    expect(playerIdKey('g1')).toBe('playerId:g1');
    expect(playerIdKey('g2')).toBe('playerId:g2');
  });

  it('reads and writes a per-game handle', async () => {
    const { readPlayerId, writePlayerId } = await import('../app/lib/game-seat');
    writePlayerId('g1', 'h1');
    expect(readPlayerId('g1')).toBe('h1');
    expect(readPlayerId('g2')).toBeNull();
  });

  it('ensurePlayerId generates and persists one handle per game', async () => {
    const { ensurePlayerId, readPlayerId } = await import('../app/lib/game-seat');
    const a = ensurePlayerId('g1');
    expect(a).toBeTruthy();
    expect(ensurePlayerId('g1')).toBe(a);
    const b = ensurePlayerId('g2');
    expect(b).not.toBe(a);
    expect(readPlayerId('g2')).toBe(b);
  });

  it('heals a legacy bare key read into the per-game key', async () => {
    const { readPlayerId, ensurePlayerId, playerIdKey } = await import('../app/lib/game-seat');
    sessionStorage.setItem('playerId', 'legacy-handle');
    // A legacy-only session still seats its handle for this game...
    expect(readPlayerId('g9')).toBe('legacy-handle');
    // ...and the first ensure call migrates it to the per-game key.
    expect(ensurePlayerId('g9')).toBe('legacy-handle');
    expect(sessionStorage.getItem(playerIdKey('g9'))).toBe('legacy-handle');
  });

  it('is inert during SSR (no window)', async () => {
    const { readPlayerId, ensurePlayerId } = await import('../app/lib/game-seat');
    vi.unstubAllGlobals();
    vi.stubGlobal('window', undefined);
    expect(readPlayerId('g1')).toBeNull();
    expect(() => ensurePlayerId('g1')).not.toThrow();
  });
});