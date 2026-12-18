// test/auth-page.test.ts
// GET /auth is a bookmarkable sign-in page: guests see it, signed-in users are
// redirected to /profile. "cloudflare:workers" is aliased in vitest.config.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';
import { signSession } from '../app/lib/auth';

const SECRET = 'dGVzdC1zZWNyZXQtYmFzZTY0LWVuY29kZWQtMzItYnl0ZXMtbG9uZyE='; // 32 bytes base64

function useEnv() {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  Object.assign(cfEnv, { AUTH_SECRET: SECRET });
}

const args = (request: Request) => ({ request, params: {} }) as any;

beforeEach(() => {
  vi.restoreAllMocks();
  useEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /auth (sign-in page)', () => {
  it('renders for guests without a session cookie', async () => {
    const { loader } = await import('../app/routes/auth/+page');
    const data = await loader(args(new Request('http://localhost/auth'))) as any;
    expect(data.user).toBeNull();
  });

  it('redirects signed-in users to /profile', async () => {
    const { loader } = await import('../app/routes/auth/+page');
    const token = await signSession(
      { sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' },
      SECRET,
    );
    const req = new Request('http://localhost/auth', { headers: { Cookie: `session=${token}` } });
    try {
      await loader(args(req));
      expect.unreachable('should have thrown a redirect');
    } catch (e) {
      const res = e as Response;
      expect(res.status).toBe(302);
      expect(res.headers.get('Location')).toBe('/profile');
    }
  });

  it('renders for guests when the token is tampered', async () => {
    const { loader } = await import('../app/routes/auth/+page');
    const token = await signSession({ sub: '42', email: 'a@b.c', name: 'Ann', avatar: 'http://p' }, SECRET);
    const req = new Request('http://localhost/auth', {
      headers: { Cookie: `session=${token.slice(0, -5)}xxxxx` },
    });
    const data = await loader(args(req)) as any;
    expect(data.user).toBeNull();
  });
});