// app/lib/game-seat.ts
// The seat handle (the re-seat credential) is scoped per game: the bare
// "playerId" key was shared with Quick Play and every other game, so a stale
// handle could seat or spectate on the wrong game. One key shape, used by the
// create form, quick play, the challenge lobby, and the game page.
const LEGACY_KEY = 'playerId';

export function playerIdKey(gameId: string): string {
  return `${LEGACY_KEY}:${gameId}`;
}

/** This game's handle, or null. Falls back to the legacy bare key once so a session mid-game before this change keeps its seat. */
export function readPlayerId(gameId: string): string | null {
  if (typeof window === 'undefined') return null;
  const perGame = sessionStorage.getItem(playerIdKey(gameId));
  if (perGame) return perGame;
  return sessionStorage.getItem(LEGACY_KEY);
}

export function writePlayerId(gameId: string, handle: string): void {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem(playerIdKey(gameId), handle);
}

/** The existing per-game handle, or a fresh persisted one — never shared across games. */
export function ensurePlayerId(gameId: string): string {
  const existing = readPlayerId(gameId);
  if (existing) {
    // Heal a legacy bare-key read: the handle belongs to THIS game now.
    writePlayerId(gameId, existing);
    return existing;
  }
  const created = crypto.randomUUID();
  writePlayerId(gameId, created);
  return created;
}