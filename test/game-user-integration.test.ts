// test/game-user-integration.test.ts
// Task 7: games linked to authenticated users — white_user_id on create,
// userId on join persisted to the games FK columns, userIds in state payload.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';
import { signSession } from '../app/lib/auth';
import { GameRoom } from '../app/lib/game-room';

const SECRET = 'dGVzdC1zZWNyZXQtYmFzZTY0LWVuY29kZWQtMzItYnl0ZXMtbG9uZyE=';

function useEnv(overrides: Record<string, unknown>) {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  Object.assign(cfEnv, { AUTH_SECRET: SECRET }, overrides);
}

function makeDbMock() {
  const run = vi.fn().mockResolvedValue({ success: true, meta: { last_row_id: 1 } });
  const first = vi.fn().mockResolvedValue(null);
  const bind = vi.fn().mockReturnValue({ first, run });
  const prepare = vi.fn().mockReturnValue({ bind });
  return { db: { prepare }, prepare, bind, first, run };
}

async function sessionCookie(userId = 42): Promise<string> {
  const token = await signSession(
    { sub: String(userId), email: 'a@b.c', name: 'Ann', avatar: '' },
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

describe('POST /api/games (create game as authenticated user)', () => {
  it('stores white_user_id and passes whiteUserId to the DO init', async () => {
    const { action } = await import('../app/routes/api/games');
    const { db, bind } = makeDbMock();
    const doFetch = vi.fn().mockResolvedValue(new Response('OK'));
    useEnv({
      DB: db,
      CHESS_ROOM: {
        idFromName: vi.fn().mockReturnValue('do-id'),
        get: vi.fn().mockReturnValue({ fetch: doFetch }),
      },
    });

    const req = new Request('http://localhost/api/games', {
      method: 'POST',
      headers: { Cookie: await sessionCookie(42), 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeControl: '10+0' }),
    });
    const res = await action({ request: req, params: {} } as any) as Response;
    expect(res.status).toBe(200);
    const data = await res.json() as any;
    expect(data.gameId).toBeTruthy();

    // INSERT INTO games ... binds the user id as white_user_id
    const insertCall = bind.mock.calls.find((args) => args.includes(42));
    expect(insertCall).toBeTruthy();

    // DO init carries whiteUserId
    const initCall = doFetch.mock.calls.find(([url]) => String(url).includes('/init'));
    expect(initCall).toBeTruthy();
    expect(String(initCall![1].body)).toContain('"whiteUserId":42');
  });

  it('creates a guest game (white_user_id null) when unauthenticated', async () => {
    const { action } = await import('../app/routes/api/games');
    const { db, bind } = makeDbMock();
    useEnv({
      DB: db,
      CHESS_ROOM: {
        idFromName: vi.fn().mockReturnValue('do-id'),
        get: vi.fn().mockReturnValue({ fetch: vi.fn().mockResolvedValue(new Response('OK')) }),
      },
    });
    const req = new Request('http://localhost/api/games', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeControl: '10+0' }),
    });
    const res = await action({ request: req, params: {} } as any) as Response;
    expect(res.status).toBe(200);
    const insertCall = bind.mock.calls.find((args) => args.includes(null));
    expect(insertCall).toBeTruthy();
  });
});

describe('GameRoom userId on join', () => {
  function makeRoom(dbMock: ReturnType<typeof makeDbMock>) {
    const state = { id: { name: 'game:g1' } } as any;
    return new GameRoom(state, { DB: dbMock.db, CHESS_ROOM: {} } as any);
  }

  it('accepts userId on join, reports it in state, persists the FK', async () => {
    const dbMock = makeDbMock();
    const room = makeRoom(dbMock);
    const sent: string[] = [];
    const ws = {
      readyState: 1, // WebSocket.OPEN
      send: (s: string) => sent.push(s),
      addEventListener: vi.fn(),
      close: vi.fn(),
    };
    (room as any).sockets.set('p1', ws);
    (room as any).socketUserIds.set('p1', 7); // session verified at the handshake

    await (room as any).handleInit(
      new Request('https://internal/init', {
        method: 'POST',
        body: JSON.stringify({
          gameId: 'g1',
          whitePlayerId: 'w1',
          blackPlayerId: 'b1',
          timeControlMs: 600000,
        }),
      }),
    );
    (room as any).handleMessage('p1', JSON.stringify({ type: 'join', playerId: 'w1' }));

    const stateMsg = sent.map((s) => JSON.parse(s)).find((m) => m.type === 'state');
    expect(stateMsg).toBeTruthy();
    expect(stateMsg.payload.whiteUserId).toBe(7);
    expect(stateMsg.payload.yourColor).toBe('w');

    // FK persisted to D1
    expect(
      dbMock.prepare.mock.calls.some(([sql]) => String(sql).includes('white_user_id')),
    ).toBe(true);
  });

  it('black joiner with userId persists black_user_id', async () => {
    const dbMock = makeDbMock();
    const room = makeRoom(dbMock);
    const sent: string[] = [];
    const ws = { readyState: 1, send: (s: string) => sent.push(s), addEventListener: vi.fn(), close: vi.fn() };
    (room as any).sockets.set('p2', ws);
    (room as any).socketUserIds.set('p2', 9); // session verified at the handshake

    await (room as any).handleInit(
      new Request('https://internal/init', {
        method: 'POST',
        body: JSON.stringify({
          gameId: 'g1',
          whitePlayerId: 'w1',
          blackPlayerId: 'b1',
          timeControlMs: 600000,
          whiteUserId: 7,
        }),
      }),
    );
    (room as any).handleMessage('p2', JSON.stringify({ type: 'join', playerId: 'b1', userId: 9 }));

    const stateMsg = sent.map((s) => JSON.parse(s)).find((m) => m.type === 'state');
    expect(stateMsg.payload.blackUserId).toBe(9);
    expect(stateMsg.payload.yourColor).toBe('b');
    expect(
      dbMock.prepare.mock.calls.some(([sql]) => String(sql).includes('black_user_id')),
    ).toBe(true);
  });
});

describe('GET /api/games/:id', () => {
  it('returns whiteUserId/blackUserId', async () => {
    const { loader } = await import('../app/routes/api/games.$id');
    const game = {
      id: 'g1',
      white_player_id: 'w1',
      black_player_id: 'b1',
      time_control_ms: 600000,
      status: 'active',
      fen: 'start',
      pgn: '',
      white_user_id: 7,
      black_user_id: 9,
    };
    const first = vi.fn().mockResolvedValue(game);
    const bind = vi.fn().mockReturnValue({ first });
    const prepare = vi.fn().mockReturnValue({ bind });
    useEnv({ DB: { prepare } });

    const res = await loader({ params: { id: 'g1' } } as any) as Response;
    expect(res.status).toBe(200);
    const data = await res.json() as any;
    expect(data.whiteUserId).toBe(7);
    expect(data.blackUserId).toBe(9);
  });
});
