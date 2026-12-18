// test/auth-flow.test.ts
// Route-level tests for the Google OAuth flow (sign in, callback, logout, profile).
// "cloudflare:workers" is aliased to test/mocks/cloudflare-workers.ts in vitest.config.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';
import { signSession } from '../app/lib/auth';

const SECRET = 'dGVzdC1zZWNyZXQtYmFzZTY0LWVuY29kZWQtMzItYnl0ZXMtbG9uZyE='; // 32 bytes base64

function useEnv(overrides: Record<string, unknown>) {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  Object.assign(cfEnv, {
    GOOGLE_CLIENT_ID: 'test-client-id',
    GOOGLE_CLIENT_SECRET: 'test-client-secret',
    AUTH_SECRET: SECRET,
    DB: { prepare: vi.fn() },
  }, overrides);
}

const args = (request: Request) => ({ request, params: {} }) as any;

function makeDbMock(lastRowId = 42) {
  const run = vi.fn().mockResolvedValue({ success: true, meta: { last_row_id: lastRowId } });
  const first = vi.fn().mockResolvedValue(null);
  const all = vi.fn().mockResolvedValue({ results: [] });
  const bind = vi.fn().mockReturnValue({ first, all, run });
  const prepare = vi.fn().mockReturnValue({ bind });
  return { db: { prepare }, prepare, bind, first, all, run };
}

async function sessionCookie(): Promise<string> {
  const token = await signSession(
    { sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' },
    SECRET,
  );
  return `session=${token}`;
}

beforeEach(() => {
  vi.restoreAllMocks();
  useEnv({});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /auth/google', () => {
  it('redirects to Google with state cookie and redirect cookie', async () => {
    const { loader } = await import('../app/routes/auth/google');
    const res = await loader(args(new Request('http://localhost/auth/google?redirect=/game/123'))) as Response;
    expect(res.status).toBe(302);
    const location = res.headers.get('Location')!;
    expect(location).toContain('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location).toContain('client_id=test-client-id');
    expect(location).toContain('redirect_uri=http%3A%2F%2Flocalhost%2Fauth%2Fcallback');
    const state = new URL(location).searchParams.get('state')!;
    expect(state.length).toBeGreaterThanOrEqual(32);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some(c => c.startsWith(`oauth_state=${state};`))).toBe(true);
    expect(cookies.some(c => c.startsWith('oauth_redirect=%2Fgame%2F123;'))).toBe(true);
  });

  it('redirects already-authenticated users to the target without Google', async () => {
    const { loader } = await import('../app/routes/auth/google');
    const req = new Request('http://localhost/auth/google?redirect=/profile', {
      headers: { Cookie: await sessionCookie() },
    });
    const res = await loader(args(req)) as Response;
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/profile');
  });
});

describe('GET /auth/callback', () => {
  it('returns 400 when code is missing', async () => {
    const { loader } = await import('../app/routes/auth/callback');
    const res = await loader(args(new Request('http://localhost/auth/callback?state=x'))) as Response;
    expect(res.status).toBe(400);
  });

  it('returns 400 when state does not match the cookie (CSRF)', async () => {
    const { loader } = await import('../app/routes/auth/callback');
    const req = new Request('http://localhost/auth/callback?code=c1&state=evil', {
      headers: { Cookie: 'oauth_state=good' },
    });
    const res = await loader(args(req)) as Response;
    expect(res.status).toBe(400);
    expect(res.headers.get('Location')).toBeNull();
  });

  it('exchanges code, upserts user, sets session cookie, redirects to target', async () => {
    const { loader } = await import('../app/routes/auth/callback');
    const { db, prepare } = makeDbMock(42);
    useEnv({ DB: db });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'tok-1', expires_in: 3600 }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ sub: 'g-1', email: 'a@b.c', name: 'Ann', picture: 'http://p' }) }));

    const req = new Request('http://localhost/auth/callback?code=c1&state=s1', {
      headers: { Cookie: 'oauth_state=s1; oauth_redirect=%2Fprofile' },
    });
    const res = await loader(args(req)) as Response;

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/profile');
    const cookies = res.headers.getSetCookie();
    expect(cookies.some(c => c.startsWith('session='))).toBe(true);
    expect(cookies.some(c => c.startsWith('oauth_state=;') && c.includes('Max-Age=0'))).toBe(true);
    // user upserted into D1 by google_id
    expect(prepare.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO users'))).toBe(true);
    expect(prepare.mock.calls.some(([sql]) => String(sql).includes('google_id'))).toBe(true);
  });

  it('rejects an open-redirect target and falls back to /profile', async () => {
    const { loader } = await import('../app/routes/auth/callback');
    const { db } = makeDbMock();
    useEnv({ DB: db });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'tok-1' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ sub: 'g-1', email: 'a@b.c', name: 'Ann', picture: '' }) }));
    const req = new Request('http://localhost/auth/callback?code=c1&state=s1', {
      headers: { Cookie: 'oauth_state=s1; oauth_redirect=https%3A%2F%2Fevil.example' },
    });
    const res = await loader(args(req)) as Response;
    expect(res.headers.get('Location')).toBe('/profile');
  });
});

describe('POST /auth/logout', () => {
  it('clears the session cookie and redirects home', async () => {
    const { action } = await import('../app/routes/auth/logout');
    const res = await action(args(new Request('http://localhost/auth/logout', { method: 'POST' }))) as Response;
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/');
    const cookies = res.headers.getSetCookie();
    expect(cookies.some(c => c.startsWith('session=;') && c.includes('Max-Age=0'))).toBe(true);
  });
});

describe('GET /profile', () => {
  it('redirects unauthenticated users to /auth/google', async () => {
    const { loader } = await import('../app/routes/profile');
    try {
      await loader(args(new Request('http://localhost/profile')));
      expect.unreachable('should have thrown a redirect');
    } catch (e) {
      const res = e as Response;
      expect(res.status).toBe(302);
      expect(res.headers.get('Location')).toBe('/auth/google?redirect=%2Fprofile');
    }
  });

  it('returns the session user when the cookie is valid', async () => {
    const { loader } = await import('../app/routes/profile');
    useEnv({ DB: makeDbMock().db });
    const req = new Request('http://localhost/profile', {
      headers: { Cookie: await sessionCookie() },
    });
    const data = await loader(args(req)) as any;
    expect(data.user).toMatchObject({ sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' });
    expect(data.stats).toEqual({ total: 0, wins: 0, losses: 0, draws: 0, abandoned: 0, winRate: null, poolStats: { '1+0': 0, '3+0': 0, '5+0': 0, '10+0': 0, '15+10': 0 } });
    expect(data.recent).toEqual([]);
  });

  it('redirects when the token is tampered', async () => {
    const { loader } = await import('../app/routes/profile');
    const token = await signSession({ sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' }, SECRET);
    const req = new Request('http://localhost/profile', {
      headers: { Cookie: `session=${token.slice(0, -5)}xxxxx` },
    });
    await expect(loader(args(req))).rejects.toMatchObject({ status: 302 });
  });
});
