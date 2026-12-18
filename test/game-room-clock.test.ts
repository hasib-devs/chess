// Regression tests for the server-side chess clock.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameRoom } from '../app/lib/game-room';

function makeDbMock() {
  const run = async () => ({ success: true, meta: { last_row_id: 1 } });
  const first = async () => null;
  const bind = () => ({ first, run });
  const prepare = () => ({ bind });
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

function initRoom(room: GameRoom, config: Record<string, unknown> = {}) {
  return (room as any).handleInit(
    new Request('https://internal/init', {
      method: 'POST',
      body: JSON.stringify({
        gameId: 'g1',
        whitePlayerId: 'w1',
        blackPlayerId: 'b1',
        timeControlMs: 600000,
        ...config,
      }),
    }),
  );
}

function joinBoth(room: GameRoom, whiteName = 'conn-white', blackName = 'conn-black') {
  const white = fakeSocket();
  const black = fakeSocket();
  (room as any).sockets.set(blackName, black.ws);
  (room as any).sockets.set(whiteName, white.ws);
  (room as any).handleJoin(blackName, 'b1');
  (room as any).handleJoin(whiteName, 'w1');
  return { white, black };
}

function clockMessages(socket: { sent: string[] }) {
  return socket.sent.map((raw) => JSON.parse(raw)).filter((msg) => msg.type === 'clock');
}

describe('GameRoom clock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('unlimited never persists a clock to storage', async () => {
    const puts: string[] = [];
    const room = makeRoom(makeDbMock());
    (room as any).state = {
      storage: { put: async (k: string) => void puts.push(k), get: async () => undefined, delete: async () => {} },
    };
    await initRoom(room, { timeControlMs: 0, incrementMs: 0 });
    const { white } = joinBoth(room);
    (room as any).handleMove('conn-white', { type: 'move', from: 'e2', to: 'e4' });
    await vi.advanceTimersByTimeAsync(20000);
    expect(puts).not.toContain('clock');
    expect(white.sent.map((raw) => JSON.parse(raw)).some((m) => m.type === 'clock')).toBe(false);
  });

  it('unlimited never starts a clock and never ends on time', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, { timeControlMs: 0, incrementMs: 0 });
    const { white, black } = joinBoth(room);
    await vi.advanceTimersByTimeAsync(10000);

    expect((room as any).clockTimer).toBeNull();
    expect(clockMessages(white)).toHaveLength(0);
    expect(clockMessages(black)).toHaveLength(0);

    (room as any).handleMove('conn-white', { type: 'move', from: 'e2', to: 'e4' });
    await vi.advanceTimersByTimeAsync(10000);
    const over = [...white.sent, ...black.sent]
      .map((raw) => JSON.parse(raw))
      .filter((msg) => msg.type === 'game_over');
    expect(over).toHaveLength(0);
  });

  it('unlimited survives a reload (cold DO) without timing out', async () => {
    // Room 1: an unlimited game plays a move, then the DO is evicted.
    const room = makeRoom(makeDbMock());
    await initRoom(room, { timeControlMs: 0, incrementMs: 0 });
    joinBoth(room);
    (room as any).handleMove('conn-white', { type: 'move', from: 'e2', to: 'e4' });
    expect((room as any).chess.fen()).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');

    // Room 2: a fresh DO over a DB mock whose row says "active, unlimited".
    const storedRow = {
      id: 'g1',
      white_player_id: 'w1',
      black_player_id: 'b1',
      white_user_id: null,
      black_user_id: null,
      time_control_ms: 0,
      fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      pgn: '1. e4',
      status: 'active',
      result: null,
    };
    const db2 = {
      prepare: () => ({ bind: () => ({ first: async () => storedRow, run: async () => ({}) }) }),
    };
    const state = { id: { name: 'game:g1' }, storage: { get: async () => undefined, put: async () => {}, delete: async () => {} } } as any;
    const fresh = new GameRoom(state, { DB: db2, CHESS_ROOM: {} } as any);
    await (fresh as any).loadFromStorage();
    const { white: w2, black: b2 } = joinBoth(fresh);
    await vi.advanceTimersByTimeAsync(10000);

    (fresh as any).handleMove('conn-black', { type: 'move', from: 'e7', to: 'e5' });
    await vi.advanceTimersByTimeAsync(10000);
    const over = [...w2.sent, ...b2.sent]
      .map((raw) => JSON.parse(raw))
      .filter((msg) => msg.type === 'game_over');
    expect(over).toHaveLength(0);
    expect((fresh as any).chess.fen()).toBe('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
  });

  it('adds the increment to the mover only', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, { timeControlMs: 30000, incrementMs: 10000 });
    const { white, black } = joinBoth(room);
    await vi.advanceTimersByTimeAsync(5000);
    // 5 interval ticks: the first only activates white's clock, so 4s burned
    expect((room as any).clock.whiteMs).toBe(26000);
    expect((room as any).clock.blackMs).toBe(30000);

    (room as any).handleMove('conn-white', { type: 'move', from: 'e2', to: 'e4' });
    // the move lands on the same fake-time instant as the last tick: no extra elapsed
    expect((room as any).clock.whiteMs).toBe(36000);
    expect((room as any).clock.blackMs).toBe(30000);

    await vi.advanceTimersByTimeAsync(3000);
    expect((room as any).clock.blackMs).toBe(27000);
    expect(clockMessages(white).length).toBeGreaterThan(0);
    expect(black.sent.length).toBeGreaterThan(0);
  });

  it('does not time out before the budget is exhausted', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room, { timeControlMs: 30000, incrementMs: 0 });
    const { white, black } = joinBoth(room);
    (room as any).handleMove('conn-white', { type: 'move', from: 'e2', to: 'e4' });
    await vi.advanceTimersByTimeAsync(5000);

    const over = [...white.sent, ...black.sent]
      .map((raw) => JSON.parse(raw))
      .filter((msg) => msg.type === 'game_over');
    expect(over).toHaveLength(0);
    // white moved instantly (full budget), black has been ticking
    expect((room as any).clock.whiteMs).toBe(30000);
    expect((room as any).clock.blackMs).toBe(25000);
  });

  it('does not tick until both players are connected', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const black = fakeSocket();
    (room as any).sockets.set('conn-black', black.ws);

    (room as any).handleJoin('conn-black', 'b1');
    await vi.advanceTimersByTimeAsync(5000);

    expect((room as any).clock.whiteMs).toBe(600000);
    expect(black.sent.filter((raw) => raw.includes('"type":"clock"'))).toHaveLength(0);
  });

  it('never stacks a second socket onto an occupied seat', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const first = fakeSocket();
    const second = fakeSocket();
    const third = fakeSocket();
    (room as any).sockets.set('conn-1', first.ws);
    (room as any).sockets.set('conn-2', second.ws);
    (room as any).sockets.set('conn-3', third.ws);

    (room as any).handleJoin('conn-1', 'w1'); // white
    (room as any).handleJoin('conn-2', 'b1'); // black
    // both seats are now taken: a handle claim cannot stack onto a live seat
    (room as any).handleJoin('conn-3', 'w1');

    const colors = [...(room as any).socketColors.entries()];
    expect(colors.filter(([, c]) => c === 'w')).toHaveLength(1);
    expect(colors.filter(([, c]) => c === 'b')).toHaveLength(1);
    expect((room as any).socketColors.get('conn-3')).toBeNull();
  });

  it('ticks once both players are connected and stops when the room empties', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const black = fakeSocket();
    const white = fakeSocket();
    (room as any).sockets.set('conn-black', black.ws);
    (room as any).sockets.set('conn-white', white.ws);

    (room as any).handleJoin('conn-black', 'b1');
    (room as any).handleJoin('conn-white', 'w1');
    await vi.advanceTimersByTimeAsync(10000);

    expect((room as any).clock.whiteMs).toBeLessThan(600000);
    expect((room as any).clock.whiteMs).toBeGreaterThanOrEqual(600000 - 11000);
    const clockMessages = white.sent
      .map((raw) => JSON.parse(raw))
      .filter((msg) => msg.type === 'clock');
    expect(clockMessages.length).toBeGreaterThanOrEqual(9);

    (room as any).handleDisconnect('conn-white');
    (room as any).handleDisconnect('conn-black');
    const frozen = (room as any).clock.whiteMs;
    await vi.advanceTimersByTimeAsync(5000);
    expect((room as any).clock.whiteMs).toBe(frozen);
  });
});