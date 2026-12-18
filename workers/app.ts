import { createRequestHandler } from 'react-router';
import { GameRoom, MatchQueue } from './durable-objects';
import { gameWebSocketStub } from './ws-proxy';

const requestHandler = createRequestHandler(
  () => import('virtual:react-router/server-build'),
  import.meta.env.MODE,
);

export default {
  async fetch(request, env, ctx) {
    const websocket = await gameWebSocketStub(request, env);
    if (websocket) return websocket;
    return requestHandler(request);
  },
} satisfies ExportedHandler<Env>;

export { GameRoom, MatchQueue };