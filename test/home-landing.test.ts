// test/home-landing.test.ts
// Landing page (/) resolves the session user server-side so the page can show
// "Sign in with Google" or the signed-in user. "cloudflare:workers" is aliased
// to test/mocks/cloudflare-workers.ts in vitest.config.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';
import { signSession } from '../app/lib/auth';

const SECRET = 'dGVzdC1zZWNyZXQtYmFzZTY0LWVuY29kZWQtMzItYnl0ZXMtbG9uZyE='; // 32 bytes base64

function useEnv(overrides: Record<string, unknown> = {}) {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  Object.assign(cfEnv, { AUTH_SECRET: SECRET }, overrides);
}

const args = (request: Request) => ({ request, params: {} }) as any;

async function sessionCookie(): Promise<string> {
  const token = await signSession(
    { sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' },
    SECRET,
  );
  return `session=${token}`;
}

beforeEach(() => {
  vi.restoreAllMocks();
  useEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET / (landing)', () => {
  it('returns no user when there is no session cookie', async () => {
    const { loader } = await import('../app/routes/home');
    const data = await loader(args(new Request('http://localhost/'))) as any;
    expect(data.user).toBeNull();
  });

  it('returns the session user when the cookie is valid', async () => {
    const { loader } = await import('../app/routes/home');
    const req = new Request('http://localhost/', {
      headers: { Cookie: await sessionCookie() },
    });
    const data = await loader(args(req)) as any;
    expect(data.user).toMatchObject({ sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' });
  });

  it('returns recent games for a signed-in user', async () => {
    const { loader } = await import('../app/routes/home');
    const row = {
      id: 'g1',
      white_user_id: 42,
      black_user_id: 2,
      status: 'active',
      created_at: 1700000000000,
      time_control_ms: 600000,
      increment_ms: 0,
      white_name: 'Ann',
      black_name: 'Bob',
      move_count: 4,
    };
    const db = {
      prepare: () => ({
        bind: () => ({
          all: async () => ({ results: [row] }),
        }),
      }),
    };
    useEnv({ DB: db });
    const req = new Request('http://localhost/', { headers: { Cookie: await sessionCookie() } });
    const data = await loader(args(req)) as any;
    expect(data.user.sub).toBe('42');
    expect(data.recentGames).toHaveLength(1);
    expect(data.recentGames[0]).toMatchObject({
      id: 'g1',
      opponentName: 'Bob',
      timeControlMs: 600000,
      incrementMs: 0,
    });
  });

  it('returns no recent games for guests', async () => {
    const { loader } = await import('../app/routes/home');
    const data = await loader(args(new Request('http://localhost/'))) as any;
    expect(data.user).toBeNull();
    expect(data.recentGames).toEqual([]);
  });

  it('returns no user when the token is tampered', async () => {
    const { loader } = await import('../app/routes/home');
    const token = await signSession({ sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' }, SECRET);
    const req = new Request('http://localhost/', {
      headers: { Cookie: `session=${token.slice(0, -5)}xxxxx` },
    });
    const data = await loader(args(req)) as any;
    expect(data.user).toBeNull();
  });
});