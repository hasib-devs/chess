// test/play-page.test.ts
// GET /play — Quick Play entry page. Loader requires a valid session; guests
// are redirected to sign-in. "cloudflare:workers" is aliased in vitest.config.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';
import { getUserIdFromRequest, signSession } from '../app/lib/auth';

const SECRET = 'dGVzdC1zZWNyZXQtYmFzZTY0LWVuY29kZWQtMzItYnl0ZXMtbG9uZyE=';

function useEnv(overrides: Record<string, unknown> = {}) {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  Object.assign(cfEnv, { AUTH_SECRET: SECRET }, overrides);
}

async function sessionCookie(): Promise<string> {
  const token = await signSession({ sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' }, SECRET);
  return `session=${token}`;
}

const args = (request: Request) => ({ request, params: {}, context: {} }) as any;

beforeEach(() => {
  vi.restoreAllMocks();
  useEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /play', () => {
  it('redirects unauthenticated users to sign-in', async () => {
    const { loader } = await import('../app/routes/play');
    try {
      await loader(args(new Request('http://localhost/play')));
      expect.unreachable('should have thrown a redirect');
    } catch (e) {
      const res = e as Response;
      expect(res.status).toBe(302);
      expect(res.headers.get('Location')).toBe('/auth/google?redirect=%2Fplay');
    }
  });

  it('returns the session user when the cookie is valid', async () => {
    const { loader } = await import('../app/routes/play');
    const req = new Request('http://localhost/play', { headers: { Cookie: await sessionCookie() } });
    const data = await loader(args(req)) as any;
    expect(data.user).toMatchObject({ sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' });
  });

  it('redirects when the token is tampered', async () => {
    const { loader } = await import('../app/routes/play');
    const token = await signSession({ sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' }, SECRET);
    const req = new Request('http://localhost/play', { headers: { Cookie: `session=${token.slice(0, -5)}xxxxx` } });
    await expect(loader(args(req))).rejects.toMatchObject({ status: 302 });
  });

  it('shared auth helper resolves userId the same way', async () => {
    const req = new Request('http://localhost/play', { headers: { Cookie: await sessionCookie() } });
    expect(await getUserIdFromRequest(req, SECRET)).toBe(42);
    expect(await getUserIdFromRequest(new Request('http://localhost/play'), SECRET)).toBeNull();
  });

  it('returns the live match when the user is already matched', async () => {
    const doFetch = vi.fn().mockResolvedValue(
      Response.json({ status: 'matched', gameId: 'g1', yourPlayerId: 'p1', yourColor: 'w' }),
    );
    useEnv({
      MATCH_QUEUE: { idFromName: vi.fn().mockReturnValue('q'), get: vi.fn().mockReturnValue({ fetch: doFetch }) },
    });
    const { loader } = await import('../app/routes/play');
    const req = new Request('http://localhost/play', { headers: { Cookie: await sessionCookie() } });
    const data = await loader(args(req)) as any;
    expect(data.match).toEqual({ gameId: 'g1', yourPlayerId: 'p1' });
  });

  it('returns no match (picker) while waiting or unmatched', async () => {
    const doFetch = vi.fn().mockResolvedValue(Response.json({ status: 'waiting' }));
    useEnv({
      MATCH_QUEUE: { idFromName: vi.fn().mockReturnValue('q'), get: vi.fn().mockReturnValue({ fetch: doFetch }) },
    });
    const { loader } = await import('../app/routes/play');
    const req = new Request('http://localhost/play', { headers: { Cookie: await sessionCookie() } });
    const data = await loader(args(req)) as any;
    expect(data.match).toBeNull();
  });
});