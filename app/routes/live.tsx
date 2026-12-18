// GET /live — active games for the signed-in user.
import { useState } from "react";
import { Link, redirect, useLoaderData } from "react-router";
import { env } from "cloudflare:workers";
import type { Route } from "./+types/live";
import { getSessionFromCookie, verifySession } from "../lib/auth";
import { getLiveGamesPage, enrichLiveGames, doId, type LiveGame } from "../lib/game-history";
import { formatTimeControl } from "../lib/time-controls";

type LiveGameWithPresence = LiveGame & { connected: number | null };

export async function loader({ request }: Route.LoaderArgs) {
  const token = getSessionFromCookie(request.headers.get("Cookie"));
  if (!token) throw redirect(`/auth/google?redirect=${encodeURIComponent("/live")}`);

  let payload: { sub: string; name: string; email: string };
  try {
    payload = await verifySession(token, env.AUTH_SECRET);
  } catch {
    throw redirect(`/auth/google?redirect=${encodeURIComponent("/live")}`);
  }

  const userId = Number(payload.sub);
  if (!Number.isInteger(userId)) throw redirect(`/auth/google?redirect=${encodeURIComponent("/live")}`);

  const { games, hasMore } = await getLiveGamesPage(env.DB, userId, 20, 0);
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
  return { user: { name: payload.name, email: payload.email }, games: connected, hasMore };
}

export default function Live() {
  const { games: initialGames, hasMore: initialHasMore } = useLoaderData<typeof loader>();
  const [games, setGames] = useState<LiveGameWithPresence[]>(initialGames);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadMore = async () => {
    setLoadingMore(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/games/live?offset=${games.length}&limit=20`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { games: LiveGameWithPresence[]; hasMore: boolean };
      setGames((prev) => [...prev, ...data.games]);
      setHasMore(data.hasMore);
    } catch {
      setLoadError('Could not load more games.');
    } finally {
      setLoadingMore(false);
    }
  };
  return (
    <main className="max-w-2xl mx-auto py-12 px-4">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Live games</h1>
        <Link to="/" className="text-sm text-gray-600 dark:text-gray-400 hover:underline">
          &larr; Create a game
        </Link>
      </div>
      {games.length === 0 ? (
        <div className="border rounded p-8 text-center">
          <p className="text-gray-600 dark:text-gray-400 mb-4">No active games.</p>
          <Link
            to="/"
            className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
          >
            Create a game
          </Link>
        </div>
      ) : (
        <ul className="space-y-3">
          {games.map((game) => (
            <li key={game.id} className="border rounded p-4 flex items-center justify-between gap-4">
              <div>
                <div className="font-medium">{game.opponentName}</div>
                <div className="text-sm text-gray-500 dark:text-gray-400">
                  {game.yourColor === "w" ? "You are White" : "You are Black"} ·{" "}
                  {game.moves} moves · {formatTimeControl(game.timeControlMs, game.incrementMs)} ·{" "}
                  {game.connected !== null && game.connected !== undefined
                    ? `${game.connected} connected`
                    : game.status === "waiting"
                      ? "Waiting for opponent…"
                      : "In progress"}
                </div>
              </div>
              <Link
                to={`/game/${game.id}`}
                className="text-sm text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Rejoin
              </Link>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <div className="text-center mt-4">
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="text-sm text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
          >
            {loadingMore ? "Loading…" : "Load more"}
          </button>
          {loadError && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400 mt-2">
              {loadError}{' '}
              <button type="button" onClick={loadMore} className="underline">
                Retry
              </button>
            </p>
          )}
        </div>
      )}
    </main>
  );
}