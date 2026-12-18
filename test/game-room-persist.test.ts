// Regression tests for move persistence (fen_before/fen_after).
import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { GameRoom } from '../app/lib/game-room';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function makeRecordingDb() {
  const statements: { sql: string; binds: unknown[] }[] = [];
  const prepare = (sql: string) => {
    const bind = (...binds: unknown[]) => {
      statements.push({ sql, binds });
      return {
        first: async () => null,
        run: async () => ({ success: true, meta: { last_row_id: 1 } }),
      };
    };
    return { bind };
  };
  return { db: { prepare }, prepare, statements };
}

function makeRoom(db: ReturnType<typeof makeRecordingDb>) {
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

async function setup() {
  const db = makeRecordingDb();
  const room = makeRoom(db);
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

  const white = fakeSocket();
  const black = fakeSocket();
  (room as any).sockets.set('conn-white', white.ws);
  (room as any).sockets.set('conn-black', black.ws);
  (room as any).handleJoin('conn-white', 'w1');
  (room as any).handleJoin('conn-black', 'b1');

  return { room, db, white, black };
}

describe('GameRoom move persistence', () => {
  it('stores the pre-move FEN for every move', async () => {
    const { room, db } = await setup();

    const chess = new Chess();
    chess.move({ from: 'e2', to: 'e4' });
    const afterE4 = chess.fen();
    chess.move({ from: 'e7', to: 'e5' });
    const afterE5 = chess.fen();

    (room as any).handleMove('conn-white', { type: 'move', from: 'e2', to: 'e4' });
    (room as any).handleMove('conn-black', { type: 'move', from: 'e7', to: 'e5' });

    // persistMove is fire-and-forget; let its promises settle.
    await new Promise((resolve) => setTimeout(resolve, 50));
    (room as any).stopClock();

    const inserts = db.statements.filter((s) => /INSERT INTO moves/.test(s.sql));
    expect(inserts).toHaveLength(2);

    const first = inserts[0].binds;
    expect(first[0]).toBe('g1');
    expect(first[1]).toBe(1);
    expect(first[2]).toBe('e4');
    expect(first[3]).toBe('e2e4');
    expect(first[4]).toBe(START_FEN);
    expect(first[5]).toBe(afterE4);

    const second = inserts[1].binds;
    expect(second[1]).toBe(2);
    expect(second[2]).toBe('e5');
    expect(second[4]).toBe(afterE4);
    expect(second[5]).toBe(afterE5);

    const activate = db.statements.some(
      (s) => /UPDATE games/.test(s.sql) && /status = 'active'/.test(s.sql) && s.binds[0] === 'g1',
    );
    expect(activate).toBe(true);
  });

  it('does not re-insert move rows when the game ends', async () => {
    const { room, db } = await setup();

    const chess = new Chess();
    chess.move({ from: 'e2', to: 'e4' });
    chess.move({ from: 'e7', to: 'e5' });

    (room as any).handleMove('conn-white', { type: 'move', from: 'e2', to: 'e4' });
    (room as any).handleMove('conn-black', { type: 'move', from: 'e7', to: 'e5' });

    await new Promise((resolve) => setTimeout(resolve, 50));

    const beforeEnd = db.statements.filter((s) => /INSERT INTO moves/.test(s.sql));
    expect(beforeEnd).toHaveLength(2);

    // End the game; persistGame must only update the games row, not re-insert moves.
    (room as any).endGame('resignation', 'black');
    await new Promise((resolve) => setTimeout(resolve, 50));

    const afterEnd = db.statements.filter((s) => /INSERT INTO moves/.test(s.sql));
    expect(afterEnd).toHaveLength(2);

    const finished = db.statements.some(
      (s) =>
        /UPDATE games/.test(s.sql) && s.binds[0] === 'finished' && s.binds[13] === 'g1',
    );
    expect(finished).toBe(true);

    (room as any).stopClock();
  });
});