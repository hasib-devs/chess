// Regression tests for move history loading and appending.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Chess } from 'chess.js';
import { GameRoom } from '../app/lib/game-room';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function chessAfterOpening() {
  const chess = new Chess();
  chess.move({ from: 'e2', to: 'e4' });
  chess.move({ from: 'e7', to: 'e5' });
  return chess.fen();
}

const AFTER_E4_E5 = chessAfterOpening();

const afterE4 = (() => {
  const chess = new Chess();
  chess.move({ from: 'e2', to: 'e4' });
  return chess.fen();
})();

function makeHistoryDb() {
  const statements: { sql: string; binds: unknown[] }[] = [];
  const gameRow = {
    id: 'g1',
    white_player_id: 'w1',
    black_player_id: 'b1',
    white_user_id: null,
    black_user_id: null,
    time_control_ms: 600000,
    fen: AFTER_E4_E5,
    pgn: '',
    status: 'active',
  };
  const prepare = (sql: string) => {
    const bind = (...binds: unknown[]) => {
      statements.push({ sql, binds });
      if (sql.includes('SELECT * FROM games')) {
        return {
          first: async () => gameRow,
          all: async () => ({ results: [] }),
          run: async () => ({ success: true }),
        };
      }
      if (sql.includes('FROM moves')) {
        return {
          first: async () => null,
          all: async () => ({ results: [{ san: 'e4', fen_after: afterE4 }, { san: 'e5', fen_after: AFTER_E4_E5 }] }),
          run: async () => ({ success: true }),
        };
      }
      return {
        first: async () => null,
        all: async () => ({ results: [] }),
        run: async () => ({ success: true }),
      };
    };
    return { bind };
  };
  return { db: { prepare }, statements };
}

function makeRoom(db: ReturnType<typeof makeHistoryDb>) {
  const state = { id: { name: 'game:g1' } } as any;
  return new GameRoom(state, { DB: db.db, CHESS_ROOM: {} } as any);
}

function fakeSocket() {
  const sent: string[] = [];
  return {
    sent,
    ws: {
      readyState: 1,
      send: (value: string) => sent.push(value),
      addEventListener: () => {},
      close: () => {},
    },
  };
}

describe('GameRoom move history', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads stored moves on cold start and appends new moves', async () => {
    const db = makeHistoryDb();
    const room = makeRoom(db);
    await (room as any).loadFromStorage();

    expect((room as any).historySAN).toEqual(['e4', 'e5']);
    expect((room as any).historyPositions).toEqual([afterE4, AFTER_E4_E5]);
    expect((room as any).chess.fen()).toBe(AFTER_E4_E5);

    const white = fakeSocket();
    const black = fakeSocket();
    (room as any).sockets.set('conn-white', white.ws);
    (room as any).sockets.set('conn-black', black.ws);
    (room as any).handleJoin('conn-white', 'w1');
    (room as any).handleJoin('conn-black', 'b1');

    (room as any).handleMove('conn-white', { type: 'move', from: 'g1', to: 'f3' });

    expect((room as any).historySAN).toEqual(['e4', 'e5', 'Nf3']);
    expect((room as any).historyPositions).toEqual([afterE4, AFTER_E4_E5, (room as any).chess.fen()]);
    const state = (room as any).buildStateMessage('conn-white', 'w');
    expect(state.payload.history).toEqual(['e4', 'e5', 'Nf3']);

    (room as any).stopClock();
  });

  it('clears history on rematch', async () => {
    const db = makeHistoryDb();
    const room = makeRoom(db);
    await (room as any).loadFromStorage();

    const white = fakeSocket();
    const black = fakeSocket();
    (room as any).sockets.set('conn-white', white.ws);
    (room as any).sockets.set('conn-black', black.ws);
    (room as any).handleJoin('conn-white', 'w1');
    (room as any).handleJoin('conn-black', 'b1');
    (room as any).handleMove('conn-white', { type: 'move', from: 'g1', to: 'f3' });
    (room as any).endGame('resignation', 'black');

    expect((room as any).historySAN).toEqual(['e4', 'e5', 'Nf3']);

    await (room as any).handleRematch('conn-white');
    await (room as any).handleRematch('conn-black');

    expect((room as any).historySAN).toEqual([]);
    expect((room as any).historyPositions).toEqual([]);
    const state = (room as any).buildStateMessage('conn-white', 'w');
    expect(state.payload.history).toEqual([]);
    expect((room as any).chess.fen()).toBe(START_FEN);

    (room as any).stopClock();
  });
});