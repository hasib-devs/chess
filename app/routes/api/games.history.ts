// GET /api/games/history?offset=&limit= — paginated page for the signed-in user.
import type { Route } from "./+types/games.history";
import { env } from "cloudflare:workers";
import { getUserIdFromRequest } from "../../lib/auth";
import { getHistoryPage } from "../../lib/game-history";

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await getUserIdFromRequest(request, env.AUTH_SECRET);
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(request.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 50);
  const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
  const { games, hasMore } = await getHistoryPage(env.DB, userId, limit, offset);
  return Response.json({ games, hasMore });
}