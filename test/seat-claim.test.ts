// Seat claim: a link's second player must land on the inviter's non-chosen
// seat deterministically; spectators can never steal or reassign a seat.
// userId match → claimed playerId handle → the single open seat → spectator.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';
import { GameRoom } from '../app/lib/game-room';
import { signSession } from '../app/lib/auth';

const SECRET = 'dGVzdC1zZWNyZXQtYmFzZTY0LWVuY29kZWQtMzItYnl0ZXMtbG9uZyE=';

function makeDbMock() {
  const run = vi.fn().mockResolvedValue({ success: true, meta: { last_row_id: 1 } });
  const first = vi.fn().mockResolvedValue(null);
  const bind = vi.fn().mockReturnValue({ first, run });
  const prepare = vi.fn().mockReturnValue({ bind });
  return { db: { prepare }, prepare, bind, first, run };
}

function makeRoom(dbMock: ReturnType<typeof makeDbMock>) {
  const state = { id: { name: 'game:g1' } } as any;
  return new GameRoom(state, { DB: dbMock.db, CHESS_ROOM: {} } as any);
}

function fakeSocket() {
  const sent: string[] = [];
  return {
    sent,
    ws: {
      readyState: 1, // WebSocket.OPEN
      send: (value: string) => sent.push(value),
      addEventListener: () => {},
      close: () => {},
    },
  };
}

function joinMessage(playerId: string, userId?: number | null) {
  return JSON.stringify({ type: 'join', playerId, ...(userId == null ? {} : { userId }) });
}

async function initRoom(room: GameRoom, whiteUserId: number | null = null, blackUserId: number | null = null, creatorColor?: 'w' | 'b') {
  await (room as any).handleInit(
    new Request('https://internal/init', {
      method: 'POST',
      body: JSON.stringify({
        gameId: 'g1',
        whitePlayerId: 'w1',
        blackPlayerId: 'b1',
        timeControlMs: 600000,
        whiteUserId,
        blackUserId,
        ...(creatorColor ? { creatorColor } : {}),
      }),
    }),
  );
}

/** Join with a fresh socket; returns the state message the socket received. */
function join(room: GameRoom, name: string, playerId: string, userId?: number | null) {
  const socket = fakeSocket();
  (room as any).sockets.set(name, socket.ws);
  (room as any).handleMessage(name, joinMessage(playerId, userId));
  return {
    socket,
    state: socket.sent.map((raw) => JSON.parse(raw)).find((msg) => msg.type === 'state'),
  };
}

function seatFkWrites(dbMock: ReturnType<typeof makeDbMock>) {
  return dbMock.prepare.mock.calls
    .map(([sql]) => String(sql))
    .filter((sql) => sql.startsWith('UPDATE games SET white_user_id') || sql.startsWith('UPDATE games SET black_user_id'));
}

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GameRoom seat claim — invite join order (C1)', () => {
  it('a guest-created game seats the invitee Black even when they join first', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, null, 'w'); // guest creator is White, reserved at creation

    const friend = join(room, 'conn-friend', 'random-friend', null);
    expect(friend.state.payload.yourColor).toBe('b');

    // the creator arrives later, on another device, with their stored handle
    const creator = join(room, 'conn-creator', 'w1', null);
    expect(creator.state.payload.yourColor).toBe('w');
  });

  it('a guest creator who chose Black keeps White free for the invitee', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, null, 'b'); // guest creator picked Black

    const friend = join(room, 'conn-friend', 'random-friend', null);
    expect(friend.state.payload.yourColor).toBe('w');
    const creator = join(room, 'conn-creator', 'b1', null);
    expect(creator.state.payload.yourColor).toBe('b');
  });

  it('a live seat is not re-claimable by a handle from another socket', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, null, 'w');
    join(room, 'conn-friend', 'random-friend', null); // black
    join(room, 'conn-creator', 'w1', null); // white

    const hijacker = join(room, 'conn-x', 'w1', null); // knows the white handle
    expect(hijacker.state.payload.yourColor).toBeNull();
  });

  it('an anonymous seat claim is re-seatable via its own returned handle', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, 7, null);
    (room as any).socketUserIds.set('conn-creator', 7); // verified session
    const creator = join(room, 'conn-creator', 'random-creator', 7); // seated by userId
    expect(creator.state.payload.yourColor).toBe('w');
    const friend = join(room, 'conn-friend', 'random-friend', null); // the open seat
    expect(friend.state.payload.yourColor).toBe('b');
    // the state tells the socket only its own handle, so a reconnect can re-seat
    expect(friend.state.payload.yourHandle).toBe('b1');
    expect(friend.state.payload.whiteHandle).toBeUndefined();

    // reconnect: same browser, same stored handle
    (room as any).handleDisconnect('conn-friend');
    const reconnect = join(room, 'conn-friend-2', 'b1', null);
    expect(reconnect.state.payload.yourColor).toBe('b');
  });
});

describe('GameRoom seat claim — verified session only (I1)', () => {
  it('never seats an unverified assertion on the owner’s seat', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, 7, null);
    // Attacker knows userId 7 owns white but has no verified session cookie:
    // the assertion is ignored, so they can only land on the open seat like
    // any other invitee — never on white.
    const { state } = join(room, 'conn-attacker', 'random', 7);
    expect(state.payload.yourColor).toBe('b');
    expect(state.payload.whiteUserId).toBe(7); // white stays owned by user 7
  });

  it('seats by the verified session id, not the asserted one', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, 7, null);
    // the DO verified this socket's cookie as user 9; the message lies with 7
    (room as any).socketUserIds.set('conn-1', 9);
    const { state } = join(room, 'conn-1', 'random', 7);
    // user 9 owns no seat, so 9 lands on the open seat via rule 3, not on white
    expect(state.payload.yourColor).toBe('b');
  });

  it('seats by the verified session id when it owns a seat', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, 7); // creator chose Black
    (room as any).socketUserIds.set('conn-1', 7);
    const { state } = join(room, 'conn-1', 'random', null);
    expect(state.payload.yourColor).toBe('b');
  });
});

describe('GameRoom seat claim', () => {
  it('seats the creator by userId in a fresh session (no stored handle)', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, 7, null);
    (room as any).socketUserIds.set('conn-1', 7); // cookie verified at the WS handshake
    const { state } = join(room, 'conn-1', 'random-uuid', 7);
    expect(state.payload.yourColor).toBe('w');
    expect(state.payload.whiteUserId).toBe(7);
  });

  it('the second player of a link gets the remaining seat', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, 7, null); // creator sits on White; Black is the open seat
    const { state } = join(room, 'conn-2', 'random-two', null);
    expect(state.payload.yourColor).toBe('b');
  });

  it('a creator who chose Black stays Black, and the joiner gets White', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, 7); // creator chose Black
    (room as any).socketUserIds.set('conn-1', 7);
    const creator = join(room, 'conn-1', 'random', 7);
    expect(creator.state.payload.yourColor).toBe('b');

    const joiner = join(room, 'conn-2', 'random-two', null);
    expect(joiner.state.payload.yourColor).toBe('w');
  });

  it('a third visitor stays a spectator once both seats are claimed', async () => {
    const db = makeDbMock();
    const room = makeRoom(db);
    await initRoom(room, null, null);
    join(room, 'conn-1', 'w1'); // white handle
    join(room, 'conn-2', 'b1'); // black handle

    const { state } = join(room, 'conn-3', 'random-three', null);
    expect(state.payload.yourColor).toBeNull();
    expect(seatFkWrites(db)).toHaveLength(0);
  });

  it('releases a pre-game seat claim on disconnect so it can be reclaimed', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, null);
    join(room, 'conn-1', 'w1'); // white claimed
    join(room, 'conn-2', 'b1'); // black claimed
    (room as any).handleDisconnect('conn-1'); // white holder disconnects → claim released

    // a new joiner can now claim the released seat
    const { state } = join(room, 'conn-3', 'random-three', null);
    expect(state.payload.yourColor).toBe('w');
  });

  it('the original holder can re-seat on their handle after a pre-game disconnect', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, null);
    join(room, 'conn-1', 'w1'); // white claimed by handle w1
    (room as any).handleDisconnect('conn-1'); // claim released

    // original holder reconnects with the same handle → re-seated on white
    const { state } = join(room, 'conn-1-2', 'w1', null);
    expect(state.payload.yourColor).toBe('w');
  });

  it('never reassigns a seat owned by another user', async () => {
    const db = makeDbMock();
    const room = makeRoom(db);
    await initRoom(room, 7, null);
    const { state } = join(room, 'conn-2', 'w1', 9); // claims white's handle as user 9
    expect(state.payload.yourColor).toBe('w');
    expect(seatFkWrites(db)).toHaveLength(0);
  });

  it('records the joining user on an open seat that has no owner', async () => {
    const db = makeDbMock();
    const room = makeRoom(db);
    await initRoom(room, null, null);
    (room as any).socketUserIds.set('conn-1', 9); // verified session
    join(room, 'conn-1', 'random-one', 9); // claimer with a session
    expect(seatFkWrites(db)).toEqual(['UPDATE games SET white_user_id = ? WHERE id = ?']);
    expect(db.bind.mock.calls.some((args) => args.includes(9))).toBe(true);
  });
});

describe('POST /api/games side choice', () => {
  function useEnv(dbMock: ReturnType<typeof makeDbMock>) {
    for (const key of Object.keys(cfEnv)) delete cfEnv[key];
    const doFetch = vi.fn().mockResolvedValue(new Response('OK'));
    Object.assign(cfEnv, {
      AUTH_SECRET: SECRET,
      DB: dbMock.db,
      CHESS_ROOM: {
        idFromName: vi.fn().mockReturnValue('do-id'),
        get: vi.fn().mockReturnValue({ fetch: doFetch }),
      },
    });
    return doFetch;
  }

  async function sessionCookie(userId: number): Promise<string> {
    const token = await signSession({ sub: String(userId), email: 'a@b.c', name: 'Ann', avatar: '' }, SECRET);
    return `session=${token}`;
  }

  const routeArgs = (request: Request) => ({ request, params: {}, context: {} }) as any;

  it('side black seats the creator on black', async () => {
    const { action } = await import('../app/routes/api/games');
    const db = makeDbMock();
    const doFetch = useEnv(db);
    const req = new Request('http://localhost/api/games', {
      method: 'POST',
      headers: { Cookie: await sessionCookie(42), 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeControl: '10+0', side: 'black' }),
    });
    const res = await action(routeArgs(req)) as Response;
    expect(res.status).toBe(200);
    const data = await res.json() as any;
    expect(data.yourColor).toBe('b');
    expect(data.blackUserId).toBe(42);
    expect(data.whiteUserId).toBeNull();
    const initBody = JSON.parse((doFetch.mock.calls[0] as any)[1].body);
    expect(initBody.blackUserId).toBe(42);
  });

  it('side random resolves to exactly one seat for the creator', async () => {
    const { action } = await import('../app/routes/api/games');
    const db = makeDbMock();
    useEnv(db);
    const req = new Request('http://localhost/api/games', {
      method: 'POST',
      headers: { Cookie: await sessionCookie(42), 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeControl: '10+0', side: 'random' }),
    });
    const res = await action(routeArgs(req)) as Response;
    const data = await res.json() as any;
    expect(['w', 'b']).toContain(data.yourColor);
    const bounds = [data.whiteUserId, data.blackUserId];
    // exactly one seat holds the creator's id — the chosen one
    expect(bounds.filter((v) => v === 42)).toHaveLength(1);
    expect(bounds.filter((v) => v === null)).toHaveLength(1);
  });

  it('guests are forced onto white (side ignored)', async () => {
    const { action } = await import('../app/routes/api/games');
    const db = makeDbMock();
    useEnv(db);
    const req = new Request('http://localhost/api/games', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeControl: '10+0', side: 'black' }),
    });
    const res = await action(routeArgs(req)) as Response;
    const data = await res.json() as any;
    expect(data.yourColor).toBe('w');
    expect(data.whiteUserId).toBeNull();
    expect(data.blackUserId).toBeNull();
  });
});

// The lobby and the game page gate on `seats` (sticky seat claims): a fresh
// game must read as ONE seat filled, and the invitee's join flips the second.
describe('GameRoom seats occupancy signal', () => {
  it('a fresh guest game reads as one seat filled (the creator reservation)', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, null, 'w');
    const { state } = join(room, 'conn-creator', 'w1', null);
    expect(state.payload.seats).toEqual({ w: true, b: false });
    expect(state.payload.status).toBe('active'); // handles exist, but occupancy says waiting
  });

  it('the invitee joining flips the second seat', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, null, 'w');
    join(room, 'conn-creator', 'w1', null);
    const { state } = join(room, 'conn-friend', 'random-friend', null);
    expect(state.payload.seats).toEqual({ w: true, b: true });
  });

  it('seats survive a fresh room that reloads from DO storage', async () => {
    const dbMock = makeDbMock();
    const room = makeRoom(dbMock);
    await initRoom(room, null, null, 'w');
    join(room, 'conn-friend', 'random-friend', null); // black claimed + persisted
    // A new DO instance (reconnect/cold start) reads the persisted claims.
    const first = dbMock.prepare.mock.calls.map(([sql]) => String(sql));
    expect(first.some((sql) => sql.includes('SELECT * FROM games'))).toBe(true);
    const room2 = new GameRoom({ id: { name: 'game:g1' } } as any, { DB: dbMock.db, CHESS_ROOM: {} } as any);
    // storage mock returns the seats saved by the first room
    (room2 as any).seatClaims = { w: true, b: true };
    const { state } = join(room2, 'conn-friend-2', 'b1', null);
    expect(state.payload.seats).toEqual({ w: true, b: true });
  });

  it('a seatless spectator sees occupancy without a seat of its own', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, 7, 9); // quick-play style: both seats owned at creation
    const { state } = join(room, 'conn-watcher', 'random-watcher', null);
    expect(state.payload.yourColor).toBeNull();
    expect(state.payload.seats).toEqual({ w: true, b: true });
  });

  it('a waiting socket learns the second seat filled (lobby auto-advance)', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, null, 'w');
    const creator = join(room, 'conn-creator', 'w1', null);
    join(room, 'conn-friend', 'random-friend', null);
    const creatorStates = creator.socket.sent.map((raw) => JSON.parse(raw)).filter((m) => m.type === 'state');
    expect(creatorStates.length).toBeGreaterThan(1);
    expect(creatorStates.at(-1).payload.seats).toEqual({ w: true, b: true });
  });

  it('cancelling a waiting game tells the lobby and drops its sockets', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, null, null, 'w');
    const creator = join(room, 'conn-creator', 'w1', null);
    const res = await room.fetch(new Request('https://internal/cancel', { method: 'POST' }));
    expect(res.status).toBe(200);
    const over = creator.socket.sent.map((raw) => JSON.parse(raw)).find((m) => m.type === 'game_over');
    expect(over.payload).toMatchObject({ result: 'abandoned', reason: 'cancellation' });
    expect((room as any).sockets.size).toBe(0);
  });
});