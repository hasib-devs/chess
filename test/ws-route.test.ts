// Regression tests for the production WebSocket handshake and per-socket colours.
import { describe, it, expect } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';
import { GameRoom } from '../app/lib/game-room';
import { gameWebSocketStub } from '../workers/ws-proxy';

function useEnv(overrides: Record<string, unknown>) {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  Object.assign(cfEnv, overrides);
}

function makeDbMock() {
  const run = async () => ({ success: true, meta: { last_row_id: 1 } });
  const first = async () => null;
  const bind = () => ({ first, run });
  const prepare = () => ({ bind });
  return { db: { prepare }, prepare, bind, first, run };
}

describe('GET /api/game/:id/ws forwarding', () => {
  it('forwards the original upgrade request (path + headers) to the Durable Object', async () => {
    const received: Request[] = [];
    useEnv({
      CHESS_ROOM: {
        idFromName: () => 'do-id',
        get: () => ({
          fetch: async (request: Request) => {
            received.push(request);
            return new Response(null, { status: 200 });
          },
        }),
      },
    });

    const request = new Request('http://localhost/api/game/g1/ws', {
      headers: { Upgrade: 'websocket' },
    });
    const response = await gameWebSocketStub(request, cfEnv as any);
    expect(response).not.toBeNull();
    expect(response!.status).toBe(200);
    expect(received).toHaveLength(1);
    // The old route rebuilt this as https://host/ws from request.headers, which
    // dropped the upgrade in production and made the DO return 426. Forward the
    // original URL and explicitly restore the upgrade headers.
    expect(received[0].url).toBe('http://localhost/api/game/g1/ws');
    expect(received[0].headers.get('Upgrade')).toBe('websocket');
    expect(received[0].headers.get('Connection')).toBe('Upgrade');
  });
});

describe('GameRoom socket colours', () => {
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

  it('uses the claimed player id for turn order, not socket insertion order', async () => {
    const dbMock = makeDbMock();
    const room = makeRoom(dbMock);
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

    // Black connected first, white second: the old implementation mapped
    // socket index 0 -> white and index 1 -> black, so white would be told
    // it was black and every move would be rejected with NOT_YOUR_TURN.
    const black = fakeSocket();
    const white = fakeSocket();
    (room as any).sockets.set('conn-black', black.ws);
    (room as any).sockets.set('conn-white', white.ws);
    (room as any).handleJoin('conn-black', 'b1');
    (room as any).handleJoin('conn-white', 'w1');

    (room as any).handleMove('conn-white', { type: 'move', from: 'e2', to: 'e4' });

    const messages = black.sent.map((raw) => JSON.parse(raw));
    expect(messages.some((m) => m.type === 'error' && m.code === 'NOT_YOUR_TURN')).toBe(false);
    expect(messages.some((m) => m.type === 'move' && m.payload.san === 'e4')).toBe(true);
  });
});