// GET /api/games/live — active games for the signed-in user.
import type { Route } from "./+types/games.live";
import { env } from "cloudflare:workers";
import { getUserIdFromRequest } from "../../lib/auth";
import { getLiveGamesPage, enrichLiveGames, doId } from "../../lib/game-history";

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await getUserIdFromRequest(request, env.AUTH_SECRET);
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(request.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 50);
  const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
  const { games, hasMore } = await getLiveGamesPage(env.DB, userId, limit, offset);
  const connected = await enrichLiveGames(games, async (gameId) => {
    try {
      const stub = env.CHESS_ROOM.get(doId(`game:${gameId}`));
      const res = await stub.fetch('https://game-room/status');
      const { connected } = (await res.json()) as { connected: number };
      return connected;
    } catch {
      return null;
    }
  });
  return Response.json({ games: connected, hasMore });
}