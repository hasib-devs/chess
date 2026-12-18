// Regression tests for in-place rematch in GameRoom.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

async function setup(incrementMs = 0) {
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
        incrementMs,
      }),
    }),
  );

  const white = fakeSocket();
  const black = fakeSocket();
  (room as any).sockets.set('conn-white', white.ws);
  (room as any).sockets.set('conn-black', black.ws);
  (room as any).handleJoin('conn-white', 'w1');
  (room as any).handleJoin('conn-black', 'b1');

  // Play one move and resign so the room is finished but not at the start position.
  (room as any).handleMove('conn-white', { type: 'move', from: 'e2', to: 'e4' });
  (room as any).endGame('resignation', 'black');

  return { room, db, white, black };
}

describe('GameRoom rematch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resets the board, clock and moves only after both players request it', async () => {
    const { room, db, white } = await setup();
    expect((room as any).chess.fen()).not.toBe(START_FEN);
    expect((room as any).gameOver).toBe(true);

    await (room as any).handleRematch('conn-white');
    expect((room as any).chess.fen()).not.toBe(START_FEN);
    expect((room as any).rematchColors.size).toBe(1);

    await (room as any).handleRematch('conn-black');
    expect((room as any).chess.fen()).toBe(START_FEN);
    expect((room as any).chess.turn()).toBe('w');
    expect((room as any).moveHistory).toHaveLength(0);
    expect((room as any).gameOver).toBe(false);
    expect((room as any).clock.whiteMs).toBe(600000);
    expect((room as any).clock.blackMs).toBe(600000);
    expect((room as any).clock.activeColor).toBe('w');

    const states = white.sent.map((raw) => JSON.parse(raw)).filter((m) => m.type === 'state');
    expect(states.at(-1).payload.fen).toBe(START_FEN);
    expect(states.at(-1).payload.status).toBe('active');
    expect(states.at(-1).payload.yourColor).toBe('w');

    const deleteMoves = db.statements.some(
      (s) => /DELETE FROM moves/.test(s.sql) && s.binds[0] === 'g1',
    );
    const reset = db.statements.find(
      (s) => /UPDATE games/.test(s.sql) && /result = NULL/.test(s.sql) && /ended_at = NULL/.test(s.sql),
    );
    expect(deleteMoves).toBe(true);
    expect(reset).toBeTruthy();
    expect(reset!.binds[0]).toBe(START_FEN);
    expect(reset!.binds[1]).toBe('g1');

    // The finished game is archived before the reset, so it stays in history.
    const archiveGame = db.statements.find((s) => /INSERT INTO games/.test(s.sql) && /SELECT/.test(s.sql));
    const archiveMoves = db.statements.find((s) => /INSERT INTO moves/.test(s.sql) && /SELECT/.test(s.sql));
    expect(archiveGame).toBeTruthy();
    expect(archiveMoves).toBeTruthy();
    const archivedId = archiveGame!.binds[0] as string;
    expect(archivedId).toMatch(/^g1-archive-/);
    expect(archiveMoves!.binds).toEqual([archivedId, 'g1']);
    expect(db.statements.indexOf(archiveGame!)).toBeLessThan(
      db.statements.findIndex((s) => /DELETE FROM moves/.test(s.sql)),
    );
  });

  it('archives the finished game with its increment_ms, not the default', async () => {
    const { room, db } = await setup(10000); // 10+0 game
    await (room as any).handleRematch('conn-white');
    await (room as any).handleRematch('conn-black');

    const archiveGame = db.statements.find((s) => /INSERT INTO games/.test(s.sql) && /SELECT/.test(s.sql));
    expect(archiveGame!.sql).toContain('increment_ms');
    expect(archiveGame!.sql.match(/increment_ms/g)).toHaveLength(2); // column list + SELECT
  });

  it('cancels a pending rematch when the requesting player disconnects', async () => {
    const { room } = await setup();

    await (room as any).handleRematch('conn-white');
    (room as any).handleDisconnect('conn-white');
    await (room as any).handleRematch('conn-black');

    expect((room as any).chess.fen()).not.toBe(START_FEN);
    expect((room as any).gameOver).toBe(true);
    // Black's own request is still pending; white's was cancelled on disconnect.
    expect((room as any).rematchColors.size).toBe(1);
  });

  it('serializes concurrent rematch requests so exactly one reset occurs', async () => {
    const { room, db } = await setup();
    expect((room as any).gameOver).toBe(true);

    // Fire both rematch requests without awaiting between them.
    const p1 = (room as any).handleRematch('conn-white');
    const p2 = (room as any).handleRematch('conn-black');
    await p1;
    await p2;

    // Exactly one reset: board back to start, game not over, single archive.
    expect((room as any).chess.fen()).toBe(START_FEN);
    expect((room as any).gameOver).toBe(false);
    expect((room as any).moveHistory).toHaveLength(0);
    const archiveGames = db.statements.filter(
      (s) => /INSERT INTO games/.test(s.sql) && /SELECT/.test(s.sql),
    );
    expect(archiveGames).toHaveLength(1);
  });
});