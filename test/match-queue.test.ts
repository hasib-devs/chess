// test/match-queue.test.ts
// MatchQueue DO: FIFO pairing per time control, one entry per user, match
// records in DO storage (survive a cold DO), no re-queue after a match.
// "cloudflare:workers" is aliased in vitest.config.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';

function makeDbMock() {
  const run = vi.fn().mockResolvedValue({ success: true, meta: { last_row_id: 1 } });
  const first = vi.fn().mockResolvedValue(null);
  const bind = vi.fn().mockReturnValue({ first, run });
  const prepare = vi.fn().mockReturnValue({ bind });
  return { db: { prepare }, prepare, bind, first, run };
}

function makeStorage() {
  const map = new Map<string, unknown>();
  return {
    map,
    get: vi.fn(async (k: string) => map.get(k)),
    put: vi.fn(async (k: string, v: unknown) => void map.set(k, v)),
    delete: vi.fn(async (k: string) => void map.delete(k)),
  };
}

type FakeState = ReturnType<typeof makeState>;

function makeState(storage: ReturnType<typeof makeStorage>) {
  return {
    id: { name: 'matchqueue', toString: () => 'matchqueue' },
    storage,
    blockConcurrencyWhile: (fn: () => Promise<unknown>) => fn(),
  };
}

function useEnv() {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  const db = makeDbMock();
  const doFetch = vi.fn().mockResolvedValue(new Response('OK'));
  Object.assign(cfEnv, {
    DB: db.db,
    CHESS_ROOM: {
      idFromName: vi.fn().mockReturnValue('do-id'),
      get: vi.fn().mockReturnValue({ fetch: doFetch }),
    },
  });
  return { db, doFetch };
}

async function call(room: { fetch: (r: Request) => Promise<Response> }, path: string, body: unknown) {
  const res = await room.fetch(
    new Request(`https://internal${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, body: await res.json() as any };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('MatchQueue', () => {
  it('first join queues; status reports waiting', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);

    const joined = await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    expect(joined.body).toEqual({ status: 'queued' });

    const status = await call(room, '/status', { userId: 1 });
    expect(status.body.status).toBe('waiting');
    expect(storage.map.get('waiters')).toEqual([
      { userId: 1, timeControlMs: 600000, incrementMs: 0, joinedAt: expect.any(Number), poolKey: '10+0', rating: 1500 },
    ]);
  });

  it('second join pairs both users into one game with opposite colors', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    const { db, doFetch } = useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);

    await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    const second = await call(room, '/join', { userId: 2, timeControlMs: 600000, incrementMs: 0 });
    expect(second.body.status).toBe('matched');

    const first = await call(room, '/status', { userId: 1 });
    expect(first.body.status).toBe('matched');
    expect(first.body.gameId).toBe(second.body.gameId);
    expect([first.body.yourColor, second.body.yourColor].sort()).toEqual(['b', 'w']);
    expect(first.body.yourPlayerId).not.toBe(second.body.yourPlayerId);

    // one game created, both user ids on the D1 insert (color order is random)
    expect(doFetch).toHaveBeenCalledTimes(1);
    // _joinerRating now does a SELECT bind before createGame's INSERT, so find the INSERT call
    const insertCall = db.bind.mock.calls.find((c) => typeof c[0] === 'string')!;
    expect([insertCall[9], insertCall[10]].sort()).toEqual([1, 2]);
    const initBody = JSON.parse((doFetch.mock.calls[0] as any)[1].body);
    expect([initBody.whiteUserId, initBody.blackUserId].sort()).toEqual([1, 2]);
  });

  it('does not pair across time controls', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);

    await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    expect((await call(room, '/join', { userId: 2, timeControlMs: 900000, incrementMs: 0 })).body.status).toBe('queued');

    const third = await call(room, '/join', { userId: 3, timeControlMs: 600000, incrementMs: 0 });
    expect(third.body.status).toBe('matched');
    const first = await call(room, '/status', { userId: 1 });
    expect(first.body.gameId).toBe(third.body.gameId); // 1 paired with 3, not 2
    expect((await call(room, '/status', { userId: 2 })).body.status).toBe('waiting');
  });

  it('keeps a single entry per user', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);

    await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    expect((await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 })).body.status).toBe('queued');
    expect((storage.map.get('waiters') as any[]).length).toBe(1);
  });

  it('re-join returns the existing match without creating a second game', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    const { doFetch } = useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);

    await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    const second = await call(room, '/join', { userId: 2, timeControlMs: 600000, incrementMs: 0 });
    expect(doFetch).toHaveBeenCalledTimes(1);

    // a fresh third user stays queued — existing pairs are not extended
    expect((await call(room, '/join', { userId: 3, timeControlMs: 600000, incrementMs: 0 })).body.status).toBe('queued');

    const rejoin = await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    expect(rejoin.body.status).toBe('matched');
    expect(rejoin.body.gameId).toBe(second.body.gameId);
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it('cancel removes the waiter', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);

    await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    await call(room, '/join', { userId: 2, timeControlMs: 900000, incrementMs: 0 });
    await call(room, '/cancel', { userId: 1 });
    expect((await call(room, '/status', { userId: 1 })).body.status).toBe('none');
    expect((await call(room, '/status', { userId: 2 })).body.status).toBe('waiting');
    await call(room, '/cancel', { userId: 2 });
    expect((await call(room, '/status', { userId: 2 })).body.status).toBe('none');
  });

  it('recovers a match from storage on a cold DO without re-queueing', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);
    await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    const second = await call(room, '/join', { userId: 2, timeControlMs: 600000, incrementMs: 0 });

    // brand-new DO instance (evicted + restarted) over the same storage
    const fresh = useEnv();
    const room2 = new MatchQueue(makeState(storage) as any, cfEnv as any);
    const status = await call(room2, '/status', { userId: 1 });
    expect(status.body.status).toBe('matched');
    expect(status.body.gameId).toBe(second.body.gameId);
    expect(fresh.doFetch).toHaveBeenCalledTimes(0); // no second game created
    // and re-joining via the cold DO returns the same match, still no new game
    const rejoin = await call(room2, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    expect(rejoin.body.status).toBe('matched');
    expect(rejoin.body.gameId).toBe(second.body.gameId);
    expect(fresh.doFetch).toHaveBeenCalledTimes(0);
  });

  it('serializes concurrent joins from the same user into one entry', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);

    const [a, b] = await Promise.all([
      call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 }),
      call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 }),
    ]);
    expect(a.body.status).toBe('queued');
    expect(b.body.status).toBe('queued');
    expect((storage.map.get('waiters') as any[]).filter((w) => w.userId === 1).length).toBe(1);
  });

  it('pairs only one of two concurrent second-arrivals', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    const { doFetch } = useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);

    await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    const [r2, r3] = await Promise.all([
      call(room, '/join', { userId: 2, timeControlMs: 600000, incrementMs: 0 }),
      call(room, '/join', { userId: 3, timeControlMs: 600000, incrementMs: 0 }),
    ]);
    const results = [r2.body, r3.body];
    expect(results.filter((r) => r.status === 'matched').length).toBe(1);
    expect(results.filter((r) => r.status === 'queued').length).toBe(1);
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it('does not pair a live user with a stale (abandoned) waiter', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    useEnv();
    const storage = makeStorage();
    storage.map.set('waiters', [
      { userId: 1, timeControlMs: 600000, joinedAt: Date.now() - 31 * 60 * 1000 },
    ]);
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);

    expect((await call(room, '/status', { userId: 1 })).body.status).toBe('none');
    expect((await call(room, '/join', { userId: 2, timeControlMs: 600000, incrementMs: 0 })).body.status).toBe('queued');
    expect((storage.map.get('waiters') as any[]).map((w) => w.userId)).toEqual([2]);
  });

  it('does not pair across increments and forwards the increment to createGame', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    const { doFetch } = useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);

    await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    expect((await call(room, '/join', { userId: 2, timeControlMs: 600000, incrementMs: 5000 })).body.status).toBe('queued');

    const third = await call(room, '/join', { userId: 3, timeControlMs: 600000, incrementMs: 0 });
    expect(third.body.status).toBe('matched');
    expect((await call(room, '/status', { userId: 2 })).body.status).toBe('waiting');

    expect(JSON.parse((doFetch.mock.calls[0] as any)[1].body)).toMatchObject({ timeControlMs: 600000, incrementMs: 0 });
  });

  it('sweeps expired match records on a mutating request', async () => {
    const { MatchQueue } = await import('../app/lib/match-queue');
    useEnv();
    const storage = makeStorage();
    const room = new MatchQueue(makeState(storage) as any, cfEnv as any);
    await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 });
    await call(room, '/join', { userId: 2, timeControlMs: 600000, incrementMs: 0 });

    // age both match records past the 2h TTL
    const matches = storage.map.get('matches') as Record<string, any>;
    matches['1'].createdAt = Date.now() - 3 * 60 * 60 * 1000;
    matches['2'].createdAt = Date.now() - 3 * 60 * 60 * 1000;

    expect((await call(room, '/status', { userId: 1 })).body.status).toBe('none');
    expect((await call(room, '/join', { userId: 1, timeControlMs: 600000, incrementMs: 0 })).body.status).toBe('queued');
    expect(storage.map.get('matches')).toEqual({});
  });
});