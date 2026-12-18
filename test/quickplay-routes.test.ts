// test/quickplay-routes.test.ts
// /api/quickplay/{join,status,cancel} — auth-gated pass-throughs to the
// MatchQueue DO. "cloudflare:workers" is aliased in vitest.config.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';
import { signSession } from '../app/lib/auth';

const SECRET = 'dGVzdC1zZWNyZXQtYmFzZTY0LWVuY29kZWQtMzItYnl0ZXMtbG9uZyE=';

function useEnv(doFetch: ReturnType<typeof vi.fn>) {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  Object.assign(cfEnv, {
    AUTH_SECRET: SECRET,
    MATCH_QUEUE: {
      idFromName: vi.fn().mockReturnValue('q'),
      get: vi.fn().mockReturnValue({ fetch: doFetch }),
    },
  });
}

async function sessionCookie(userId = 42): Promise<string> {
  const token = await signSession({ sub: String(userId), email: 'a@b.c', name: 'Ann', avatar: '' }, SECRET);
  return `session=${token}`;
}

const routeArgs = (request: Request) => ({ request, params: {}, context: {} }) as any;

let doFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.restoreAllMocks();
  doFetch = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /api/quickplay/join', () => {
  it('returns 401 without a session', async () => {
    const { action } = await import('../app/routes/api/quickplay/join');
    useEnv(doFetch);
    const req = new Request('http://localhost/api/quickplay/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeControl: '10min' }),
    });
    const res = await action(routeArgs(req)) as Response;
    expect(res.status).toBe(401);
    expect(doFetch).not.toHaveBeenCalled();
  });

  it('passes userId, timeControlMs and incrementMs to the DO and returns its payload', async () => {
    const { action } = await import('../app/routes/api/quickplay/join');
    doFetch.mockResolvedValue(Response.json({ status: 'queued' }));
    useEnv(doFetch);

    const req = new Request('http://localhost/api/quickplay/join', {
      method: 'POST',
      headers: { Cookie: await sessionCookie(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeControl: '15+10' }),
    });
    const res = await action(routeArgs(req)) as Response;

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'queued' });
    expect(doFetch.mock.calls[0][0]).toBe('https://internal/join');
    expect(JSON.parse((doFetch.mock.calls[0] as any)[1].body)).toEqual({ userId: 42, timeControlMs: 900000, incrementMs: 10000 });
  });

  it('rejects non-quick-play controls (unlimited) with 400', async () => {
    const { action } = await import('../app/routes/api/quickplay/join');
    doFetch.mockResolvedValue(Response.json({ status: 'queued' }));
    useEnv(doFetch);

    const req = new Request('http://localhost/api/quickplay/join', {
      method: 'POST',
      headers: { Cookie: await sessionCookie(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeControl: 'unlimited' }),
    });
    const res = await action(routeArgs(req)) as Response;

    expect(res.status).toBe(400);
    expect(doFetch).not.toHaveBeenCalled();
  });

  it('forwards the DO status when the queue rejects the join', async () => {
    const { action } = await import('../app/routes/api/quickplay/join');
    doFetch.mockResolvedValue(new Response('Invalid join payload', { status: 400 }));
    useEnv(doFetch);
    const req = new Request('http://localhost/api/quickplay/join', {
      method: 'POST',
      headers: { Cookie: await sessionCookie(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeControl: '10min' }),
    });
    const res = await action(routeArgs(req)) as Response;
    expect(res.status).toBe(400);
  });

  it('rejects a missing time control with 400', async () => {
    const { action } = await import('../app/routes/api/quickplay/join');
    doFetch.mockResolvedValue(Response.json({ status: 'queued' }));
    useEnv(doFetch);

    const req = new Request('http://localhost/api/quickplay/join', {
      method: 'POST',
      headers: { Cookie: await sessionCookie(), 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const res = await action(routeArgs(req)) as Response;
    expect(res.status).toBe(400);
    expect(doFetch).not.toHaveBeenCalled();
  });
});

describe('GET /api/quickplay/status', () => {
  it('returns 401 without a session', async () => {
    const { loader } = await import('../app/routes/api/quickplay/status');
    useEnv(doFetch);
    const res = await loader(routeArgs(new Request('http://localhost/api/quickplay/status'))) as Response;
    expect(res.status).toBe(401);
  });

  it('forwards userId and returns the DO payload', async () => {
    const { loader } = await import('../app/routes/api/quickplay/status');
    const payload = { status: 'matched', gameId: 'g1', yourPlayerId: 'p', yourColor: 'w' };
    doFetch.mockResolvedValue(Response.json(payload));
    useEnv(doFetch);

    const req = new Request('http://localhost/api/quickplay/status', {
      headers: { Cookie: await sessionCookie() },
    });
    const res = await loader(routeArgs(req)) as Response;

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(payload);
    expect(doFetch.mock.calls[0][0]).toBe('https://internal/status');
    expect(JSON.parse((doFetch.mock.calls[0] as any)[1].body)).toEqual({ userId: 42 });
  });
});

describe('POST /api/quickplay/cancel', () => {
  it('returns 401 without a session', async () => {
    const { action } = await import('../app/routes/api/quickplay/cancel');
    useEnv(doFetch);
    const res = await action(routeArgs(new Request('http://localhost/api/quickplay/cancel', { method: 'POST' }))) as Response;
    expect(res.status).toBe(401);
  });

  it('calls the DO and returns its payload', async () => {
    const { action } = await import('../app/routes/api/quickplay/cancel');
    doFetch.mockResolvedValue(Response.json({ status: 'cancelled' }));
    useEnv(doFetch);

    const req = new Request('http://localhost/api/quickplay/cancel', {
      method: 'POST',
      headers: { Cookie: await sessionCookie() },
    });
    const res = await action(routeArgs(req)) as Response;

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'cancelled' });
    expect(doFetch.mock.calls[0][0]).toBe('https://internal/cancel');
    expect(JSON.parse((doFetch.mock.calls[0] as any)[1].body)).toEqual({ userId: 42 });
  });
});