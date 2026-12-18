// test/game-create.test.ts
// createGame: shared game-creation path (D1 row + awaited GameRoom init) used
// by POST /api/games and the MatchQueue DO. "cloudflare:workers" is aliased in
// vitest.config.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';

function useEnv(overrides: Record<string, unknown> = {}) {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  Object.assign(cfEnv, overrides);
}

function makeDbMock() {
  const run = vi.fn().mockResolvedValue({ success: true, meta: { last_row_id: 1 } });
  const first = vi.fn().mockResolvedValue(null);
  const bind = vi.fn().mockReturnValue({ first, run });
  const prepare = vi.fn().mockReturnValue({ bind });
  return { db: { prepare }, prepare, bind, first, run };
}

beforeEach(() => {
  vi.restoreAllMocks();
  useEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createGame', () => {
  it('inserts D1 row with both user ids and awaits DO init', async () => {
    const { createGame } = await import('../app/lib/game-create');
    const { db, prepare, bind } = makeDbMock();
    const doFetch = vi.fn().mockResolvedValue(new Response('OK'));
    useEnv({
      DB: db,
      CHESS_ROOM: {
        idFromName: vi.fn().mockReturnValue('do-id'),
        get: vi.fn().mockReturnValue({ fetch: doFetch }),
      },
    });

    const g = await createGame(cfEnv as any, { timeControlMs: 600000, whiteUserId: 7, blackUserId: 9 });

    expect(g.gameId).not.toBe(g.whitePlayerId);
    expect(g.gameId).not.toBe(g.blackPlayerId);
    const sql = prepare.mock.calls.find(([s]) => String(s).includes('INSERT INTO games'))![0] as string;
    expect(sql).toContain('white_user_id');
    expect(sql).toContain('black_user_id');
    expect(sql).toContain('increment_ms');
    const bindArgs = bind.mock.calls[0]!;
    expect(bindArgs[3]).toBe(600000); // time_control_ms bind
    expect(bindArgs[4]).toBe(0); // increment_ms defaults to 0
    expect(bindArgs[9]).toBe(7); // white_user_id bind
    expect(bindArgs[10]).toBe(9); // black_user_id bind
    const init = doFetch.mock.calls[0];
    expect(init[0]).toBe('https://internal/init');
    expect(init[1].method).toBe('POST');
    const body = JSON.parse(init[1].body);
    expect(body.timeControlMs).toBe(600000);
    expect(body.creatorColor).toBe('w'); // the inviter's seat is reserved at creation
    expect(body.incrementMs).toBe(0);
    expect(body.whiteUserId).toBe(7);
    expect(body.blackUserId).toBe(9);
    expect(g.yourColor).toBe('w');
  });

  it('carries increments into the init body and D1 row', async () => {
    const { createGame } = await import('../app/lib/game-create');
    const { db, bind } = makeDbMock();
    const doFetch = vi.fn().mockResolvedValue(new Response('OK'));
    useEnv({
      DB: db,
      CHESS_ROOM: {
        idFromName: vi.fn().mockReturnValue('do-id'),
        get: vi.fn().mockReturnValue({ fetch: doFetch }),
      },
    });

    const g = await createGame(cfEnv as any, { timeControlMs: 900000, incrementMs: 10000, creatorUserId: 7 });

    expect(bind.mock.calls[0]![4]).toBe(10000);
    expect(g.incrementMs).toBe(10000);
    expect(JSON.parse((doFetch.mock.calls[0] as any)[1].body)).toMatchObject({ incrementMs: 10000 });
  });

  it('seats the creator on the chosen color when creatorColor is black', async () => {
    const { createGame } = await import('../app/lib/game-create');
    const { db, bind } = makeDbMock();
    const doFetch = vi.fn().mockResolvedValue(new Response('OK'));
    useEnv({
      DB: db,
      CHESS_ROOM: {
        idFromName: vi.fn().mockReturnValue('do-id'),
        get: vi.fn().mockReturnValue({ fetch: doFetch }),
      },
    });

    const g = await createGame(cfEnv as any, {
      timeControlMs: 600000,
      creatorUserId: 7,
      creatorColor: 'b',
    });

    expect(g.yourColor).toBe('b');
    expect(bind.mock.calls[0]![9]).toBeNull(); // white_user_id empty
    expect(bind.mock.calls[0]![10]).toBe(7); // black_user_id holds the creator
    const body = JSON.parse((doFetch.mock.calls[0] as any)[1].body);
    expect(body.blackUserId).toBe(7);
    expect(body.whiteUserId).toBeNull();
  });

  it('defaults user ids to null for guest games', async () => {
    const { createGame } = await import('../app/lib/game-create');
    const { db, prepare, bind } = makeDbMock();
    const doFetch = vi.fn().mockResolvedValue(new Response('OK'));
    useEnv({
      DB: db,
      CHESS_ROOM: {
        idFromName: vi.fn().mockReturnValue('do-id'),
        get: vi.fn().mockReturnValue({ fetch: doFetch }),
      },
    });

    const g = await createGame(cfEnv as any, { timeControlMs: 900000 });

    expect(g.whiteUserId).toBeNull();
    expect(g.blackUserId).toBeNull();
    expect(g.incrementMs).toBe(0);
    expect(g.yourColor).toBe('w');
    prepare.mock.calls.find(([s]) => String(s).includes('INSERT INTO games'))![0]; // sanity: insert ran
    expect(bind.mock.calls[0]![9]).toBeNull();
    expect(bind.mock.calls[0]![10]).toBeNull();
  });
});