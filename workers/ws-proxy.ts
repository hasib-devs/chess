const GAME_WS_PATH = /^\/api\/game\/([^/]+)\/ws\/?$/;

export function isGameWebSocketPath(pathname: string): boolean {
  return GAME_WS_PATH.test(pathname);
}

/**
 * Forward a game WebSocket upgrade to the room's Durable Object.
 *
 * Must be called from the Worker's top-level fetch handler with the original
 * request. React Router loaders rebuild Request objects from headers, which
 * drops hop-by-hop headers (Upgrade/Connection) in production and makes the
 * Durable Object answer 426 "Expected WebSocket".
 */
export async function gameWebSocketStub(request: Request, env: Env): Promise<Response | null> {
  const match = GAME_WS_PATH.exec(new URL(request.url).pathname);
  if (!match) return null;

  const gameId = decodeURIComponent(match[1]);
  const stub = env.CHESS_ROOM.get(env.CHESS_ROOM.idFromName(`game:${gameId}`));

  // The production Worker runtime strips hop-by-hop headers from the inbound
  // Request (Upgrade/Connection), so set them explicitly on the forwarded
  // request. Without this the Durable Object answers 426 "Expected WebSocket".
  const headers = new Headers(request.headers);
  headers.set('Upgrade', 'websocket');
  headers.set('Connection', 'Upgrade');

  const forwarded = new Request(request.url, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
  });

  return stub.fetch(forwarded);
}