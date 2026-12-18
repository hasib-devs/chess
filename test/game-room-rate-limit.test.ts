import { describe, it, expect } from 'vitest';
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
      readyState: 1,
      send: (value: string) => sent.push(value),
      addEventListener: () => {},
      close: () => {},
    },
  };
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

function messages(socket: { sent: string[] }) {
  return socket.sent.map((raw) => JSON.parse(raw));
}

describe('GameRoom rate limiting', () => {
  it('allows up to RATE_LIMIT_MAX messages per window then rejects with RATE_LIMITED', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const white = fakeSocket();
    (room as any).sockets.set('conn-white', white.ws);

    for (let i = 0; i < 20; i++) {
      (room as any).handleMessage('conn-white', JSON.stringify({ type: 'ping' }));
    }
    expect(messages(white).filter((m) => m.type === 'pong')).toHaveLength(20);

    // 21st message in the same window is rejected.
    (room as any).handleMessage('conn-white', JSON.stringify({ type: 'ping' }));
    const errors = messages(white).filter(
      (m) => m.type === 'error' && m.code === 'RATE_LIMITED',
    );
    expect(errors).toHaveLength(1);
    expect(messages(white).filter((m) => m.type === 'pong')).toHaveLength(20);

    (room as any).stopClock();
  });

  it('tracks each socket independently', async () => {
    const room = makeRoom(makeDbMock());
    await initRoom(room);
    const white = fakeSocket();
    const black = fakeSocket();
    (room as any).sockets.set('conn-white', white.ws);
    (room as any).sockets.set('conn-black', black.ws);

    for (let i = 0; i < 21; i++) {
      (room as any).handleMessage('conn-white', JSON.stringify({ type: 'ping' }));
    }
    // white is rate-limited, black is not.
    expect(
      messages(white).filter((m) => m.type === 'error' && m.code === 'RATE_LIMITED'),
    ).toHaveLength(1);
    (room as any).handleMessage('conn-black', JSON.stringify({ type: 'ping' }));
    expect(messages(black).filter((m) => m.type === 'pong')).toHaveLength(1);

    (room as any).stopClock();
  });
});
