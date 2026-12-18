// Draw and resign hardening: only seated players may end a game; declines and
// cancels reach the offerer; broadcasts carry colors, never seat handles.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GameRoom } from '../app/lib/game-room';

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

async function initRoom(room: GameRoom) {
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
}

/** Seat white and black, add a spectator, and return all three sockets. */
function seatAll(room: GameRoom) {
  const white = fakeSocket();
  const black = fakeSocket();
  const spectator = fakeSocket();
  (room as any).sockets.set('conn-white', white.ws);
  (room as any).sockets.set('conn-black', black.ws);
  (room as any).sockets.set('conn-spec', spectator.ws);
  (room as any).handleMessage('conn-white', joinMessage('w1', 1));
  (room as any).handleMessage('conn-black', joinMessage('b1', 2));
  (room as any).handleMessage('conn-spec', joinMessage('random', null));
  return { white, black, spectator };
}

function messages(socket: { sent: string[] }) {
  return socket.sent.map((raw) => JSON.parse(raw));
}

function gameOvers(socket: { sent: string[] }) {
  return messages(socket).filter((m) => m.type === 'game_over');
}

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resign', () => {
  it('a seated player may resign and the opponent wins', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black } = seatAll(room);

    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'resign' }));

    expect(gameOvers(white)).toHaveLength(1);
    expect(gameOvers(white)[0].payload).toMatchObject({ result: 'black', reason: 'resignation' });
    expect(gameOvers(black)).toHaveLength(1);
  });

  it('a spectator cannot resign', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black, spectator } = seatAll(room);

    (room as any).handleMessage('conn-spec', JSON.stringify({ type: 'resign' }));

    expect(gameOvers(spectator)).toHaveLength(0);
    expect(gameOvers(white)).toHaveLength(0);
    expect(gameOvers(black)).toHaveLength(0);
  });
});

describe('draw flow', () => {
  it('an offer reaches the opponent by color, not by seat handle', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black, spectator } = seatAll(room);

    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_offer' }));

    const offerToBlack = messages(black).filter((m) => m.type === 'draw_offer');
    expect(offerToBlack).toHaveLength(1);
    expect(offerToBlack[0]).toEqual({ type: 'draw_offer', from: 'w' });
    // draws broadcast by color — no socket ever sees a seat handle in a draw
    // message (the state message doesn't carry handles either)
    for (const socket of [white, black, spectator]) {
      for (const raw of socket.sent) {
        const msg = JSON.parse(raw);
        if (typeof msg.from === 'string') expect(['w', 'b']).toContain(msg.from);
      }
    }
  });

  it('the acceptor ends the game as a draw and both are notified', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black } = seatAll(room);

    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_offer' }));
    (room as any).handleMessage('conn-black', JSON.stringify({ type: 'draw_accept' }));

    expect(gameOvers(white)[0].payload).toMatchObject({ result: 'draw', reason: 'agreement' });
    expect(gameOvers(black)[0].payload).toMatchObject({ result: 'draw', reason: 'agreement' });
  });

  it('the offerer cannot self-accept', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black } = seatAll(room);

    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_offer' }));
    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_accept' }));

    expect(gameOvers(white)).toHaveLength(0);
    expect(gameOvers(black)).toHaveLength(0);
  });

  it('a spectator cannot accept', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black, spectator } = seatAll(room);

    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_offer' }));
    (room as any).handleMessage('conn-spec', JSON.stringify({ type: 'draw_accept' }));

    expect(gameOvers(white)).toHaveLength(0);
    expect(gameOvers(black)).toHaveLength(0);
    expect(gameOvers(spectator)).toHaveLength(0);
  });

  it('a spectator cannot offer', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black, spectator } = seatAll(room);

    (room as any).handleMessage('conn-spec', JSON.stringify({ type: 'draw_offer' }));

    expect(messages(white).filter((m) => m.type === 'draw_offer')).toHaveLength(0);
    expect(messages(black).filter((m) => m.type === 'draw_offer')).toHaveLength(0);
  });

  it('a decline notifies the offerer and clears the offer', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black } = seatAll(room);

    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_offer' }));
    (room as any).handleMessage('conn-black', JSON.stringify({ type: 'draw_decline' }));

    const declineToWhite = messages(white).filter((m) => m.type === 'draw_decline');
    expect(declineToWhite).toHaveLength(1);
    expect(declineToWhite[0]).toEqual({ type: 'draw_decline', from: 'b' });
    expect(gameOvers(white)).toHaveLength(0);

    // offer cleared: black accepting afterwards does nothing
    (room as any).handleMessage('conn-black', JSON.stringify({ type: 'draw_accept' }));
    expect(gameOvers(white)).toHaveLength(0);
  });

  it('a second offer while one is open is mutual agreement', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black } = seatAll(room);

    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_offer' }));
    (room as any).handleMessage('conn-black', JSON.stringify({ type: 'draw_offer' }));

    // both offered = agreed
    expect(gameOvers(white)[0].payload).toMatchObject({ result: 'draw', reason: 'agreement' });
    expect(gameOvers(black)[0].payload).toMatchObject({ result: 'draw', reason: 'agreement' });
  });

  it('a duplicate offer from the same player is ignored', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black } = seatAll(room);

    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_offer' }));
    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_offer' }));

    expect(messages(black).filter((m) => m.type === 'draw_offer')).toHaveLength(1);
    expect(gameOvers(black)).toHaveLength(0);
  });

  it('the offerer may cancel and the offer stops', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const { white, black } = seatAll(room);

    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_offer' }));
    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'draw_cancel' }));

    const cancelToBlack = messages(black).filter((m) => m.type === 'draw_cancel');
    expect(cancelToBlack).toHaveLength(1);
    expect(cancelToBlack[0]).toEqual({ type: 'draw_cancel', from: 'w' });
    (room as any).handleMessage('conn-black', JSON.stringify({ type: 'draw_accept' }));
    expect(gameOvers(white)).toHaveLength(0);
  });

  it('ends an insufficient-material game with reason insufficient_material', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const white = fakeSocket();
    (room as any).sockets.set('conn-white', white.ws);
    // king vs king: insufficient material
    (room as any).chess.load('k7/8/8/8/8/8/8/K7 w - - 0 1');
    (room as any).checkGameOver({} as any);
    expect((room as any).gameOver).toBe(true);
    expect((room as any).result).toBe('draw');
    const overs = white.sent
      .map((raw) => JSON.parse(raw))
      .filter((m) => m.type === 'game_over');
    expect(overs).toHaveLength(1);
    expect(overs[0].payload.reason).toBe('insufficient_material');
    (room as any).stopClock();
  });
});