// test/challenge-lobby.test.ts
// The challenge lobby's loader must never leak seat handles (they are the
// re-seat credential), and the lobby's CANCEL (DELETE) must only remove a
// still-waiting game for a participant.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';
import { signSession } from '../app/lib/auth';
import { qrDataUrl } from '../app/lib/qr';
import { speedName } from '../app/lib/time-controls';

const SECRET = 'dGVzdC1zZWNyZXQtYmFzZTY0LWVuY29kZWQtMzItYnl0ZXMtbG9uZyE=';

function useEnv(overrides: Record<string, unknown> = {}) {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  Object.assign(cfEnv, { AUTH_SECRET: SECRET }, overrides);
}

/** D1 mock whose first() returns `game` for the games SELECT. */
function dbMock(game: Record<string, unknown> | null) {
  const run = vi.fn().mockResolvedValue({ success: true, meta: {} });
  const first = vi.fn().mockResolvedValue(game);
  const bind = vi.fn().mockReturnValue({ first, run });
  const prepare = vi.fn().mockReturnValue({ bind });
  return { db: { prepare }, prepare, bind, first, run };
}

function doFetchMock(overrides: Record<string, unknown> = {}) {
  const fetch = vi.fn().mockResolvedValue(new Response('OK'));
  const CHESS_ROOM = {
    idFromName: vi.fn().mockReturnValue('do-id'),
    get: vi.fn().mockReturnValue({ fetch }),
  };
  useEnv({ ...overrides, CHESS_ROOM });
  return fetch;
}

async function sessionCookie(userId: number): Promise<string> {
  const token = await signSession({ sub: String(userId), email: 'a@b.c', name: 'Ann', avatar: '' }, SECRET);
  return `session=${token}`;
}

const loaderArgs = (request: Request, id = 'g1') => ({ request, params: { id }, context: {} }) as any;
const actionArgs = (request: Request, id = 'g1') => ({ request, params: { id }, context: {} }) as any;

const WAITING_GAME = {
  id: 'g1',
  white_user_id: 42,
  black_user_id: null,
  white_player_id: 'wp-secret',
  black_player_id: 'bp-secret',
  time_control_ms: 300000,
  increment_ms: 3000,
  status: 'waiting',
  white_name: 'Ann',
  white_avatar: 'http://p',
  black_name: null,
  black_avatar: null,
};

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /challenge/:id loader', () => {
  it('returns the game data for the challenge page', async () => {
    const { loader } = await import('../app/routes/challenge.$id');
    useEnv({ DB: dbMock(WAITING_GAME).db });
    const data = await loader(loaderArgs(new Request('http://localhost/challenge/g1'))) as any;
    expect(data).toMatchObject({
      gameId: 'g1',
      yourColor: null,
      timeControlMs: 300000,
      incrementMs: 3000,
      status: 'waiting',
      whiteName: 'Ann',
      blackName: null,
    });
  });

  it('never leaks seat handles (the re-seat credential)', async () => {
    const { loader } = await import('../app/routes/challenge.$id');
    useEnv({ DB: dbMock(WAITING_GAME).db });
    const data = await loader(loaderArgs(new Request('http://localhost/challenge/g1'))) as any;
    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain('wp-secret');
    expect(serialized).not.toContain('bp-secret');
  });

  it('seats a session user who owns a seat instantly', async () => {
    const { loader } = await import('../app/routes/challenge.$id');
    useEnv({ DB: dbMock(WAITING_GAME).db });
    const req = new Request('http://localhost/challenge/g1', { headers: { Cookie: await sessionCookie(42) } });
    const data = await loader(loaderArgs(req)) as any;
    expect(data.yourColor).toBe('w');
    expect(data.userId).toBe(42);
  });

  it('404s an unknown game', async () => {
    const { loader } = await import('../app/routes/challenge.$id');
    useEnv({ DB: dbMock(null).db });
    await expect(loader(loaderArgs(new Request('http://localhost/challenge/nope')))).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('DELETE /api/games/:id — lobby CANCEL', () => {
  const del = (body: unknown, cookie?: string) =>
    new Request('http://localhost/api/games/g1', {
      method: 'DELETE',
      headers: { ...(cookie ? { Cookie: cookie } : {}), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('deletes the waiting game and notifies the room', async () => {
    const { action } = await import('../app/routes/api/games.$id');
    const db = dbMock(WAITING_GAME);
    const doFetch = doFetchMock({ DB: db.db });
    const res = await action(actionArgs(del({ playerId: 'wp-secret' })));
    expect(res.status).toBe(204);
    const sql = db.prepare.mock.calls.map(([s]) => String(s));
    expect(sql).toContain('DELETE FROM moves WHERE game_id = ?');
    expect(sql).toContain("DELETE FROM games WHERE id = ? AND status = 'waiting'");
    expect(doFetch).toHaveBeenCalledWith('https://internal/cancel', { method: 'POST' });
  });

  it('authorizes a signed-in seat owner without a handle', async () => {
    const { action } = await import('../app/routes/api/games.$id');
    const db = dbMock(WAITING_GAME);
    doFetchMock({ DB: db.db });
    const res = await action(actionArgs(del({}, await sessionCookie(42))));
    expect(res.status).toBe(204);
  });

  it('403s a stranger with no seat and no handle', async () => {
    const { action } = await import('../app/routes/api/games.$id');
    const db = dbMock(WAITING_GAME);
    doFetchMock({ DB: db.db });
    const res = await action(actionArgs(del({ playerId: 'guess' }, await sessionCookie(999))));
    expect(res.status).toBe(403);
    expect(db.run).not.toHaveBeenCalled();
  });

  it('refuses a game already in play (409)', async () => {
    const { action } = await import('../app/routes/api/games.$id');
    const db = dbMock({ ...WAITING_GAME, status: 'active' });
    doFetchMock({ DB: db.db });
    const res = await action(actionArgs(del({ playerId: 'wp-secret' })));
    expect(res.status).toBe(409);
  });

  it('404s an unknown game', async () => {
    const { action } = await import('../app/routes/api/games.$id');
    const db = dbMock(null);
    useEnv({ DB: db.db });
    const res = await action(actionArgs(del({ playerId: 'wp-secret' })));
    expect(res.status).toBe(404);
  });

  it('405s a non-DELETE method', async () => {
    const { action } = await import('../app/routes/api/games.$id');
    useEnv({ DB: dbMock(WAITING_GAME).db });
    const req = new Request('http://localhost/api/games/g1', { method: 'PATCH', body: '{}' });
    const res = await action(actionArgs(req));
    expect(res.status).toBe(405);
  });
});

describe('QR + speed labels', () => {
  it('renders the invite URL as a PNG data URL', async () => {
    const url = await qrDataUrl('https://chess.example/challenge/abc');
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
    expect(url.length).toBeGreaterThan(1000);
  });

  it('names speed classes and keeps unlimited casual', () => {
    expect(speedName(0)).toBe('Casual');
    expect(speedName(60_000)).toBe('Bullet');
    expect(speedName(300_000)).toBe('Blitz');
    expect(speedName(900_000)).toBe('Rapid');
    expect(speedName(60 * 60_000)).toBe('Classical');
  });
});