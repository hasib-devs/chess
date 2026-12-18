// GET /history — signed-in game history. Redirects guests to Google sign-in.
import { useState } from "react";
import { Link, redirect, useLoaderData } from "react-router";
import { env } from "cloudflare:workers";
import type { Route } from "./+types/history";
import { getSessionFromCookie, verifySession } from "../lib/auth";
import {
  filterHistory,
  filterHistorySearch,
  getHistoryPage,
  type HistoryDateRange,
  type HistoryFilter,
  type HistoryGame,
} from "../lib/game-history";
import { buildResultSummary, copyText } from "../lib/share";
import { formatTimeControl } from "../lib/time-controls";

export async function loader({ request }: Route.LoaderArgs) {
  const token = getSessionFromCookie(request.headers.get("Cookie"));
  if (!token) throw redirect(`/auth/google?redirect=${encodeURIComponent("/history")}`);

  let payload: { sub: string; name: string; email: string };
  try {
    payload = await verifySession(token, env.AUTH_SECRET);
  } catch {
    throw redirect(`/auth/google?redirect=${encodeURIComponent("/history")}`);
  }

  const userId = Number(payload.sub);
  if (!Number.isInteger(userId)) throw redirect(`/auth/google?redirect=${encodeURIComponent("/history")}`);

  const { games, hasMore } = await getHistoryPage(env.DB, userId, 20, 0);
  return { user: { name: payload.name, email: payload.email }, games, hasMore };
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function resultLabel(game: HistoryGame): string {
  if (game.result === "white") return game.yourColor === "w" ? "You won" : "You lost";
  if (game.result === "black") return game.yourColor === "w" ? "You lost" : "You won";
  if (game.result === "draw") return "Draw";
  if (game.result === "abandoned") return "Abandoned";
  return "In progress";
}

function resultClasses(game: HistoryGame): string {
  if (game.result === "white" || game.result === "black") {
    const won = (game.result === "white" && game.yourColor === "w") || (game.result === "black" && game.yourColor === "b");
    return won
      ? "text-green-600 dark:text-green-400"
      : "text-red-600 dark:text-red-400";
  }
  if (game.result === "draw" || game.result === "abandoned") return "text-gray-600 dark:text-gray-400";
  return "text-blue-600 dark:text-blue-400";
}

function HistoryRow({ game }: { game: HistoryGame }) {
  const [copied, setCopied] = useState(false);

  const copySummary = async () => {
    await copyText(
      buildResultSummary(
        game.result,
        game.yourColor,
        game.moves,
        game.timeControlMs,
        game.incrementMs,
        `${window.location.origin}/game/${game.id}`,
      ),
    );
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <li className="bg-white dark:bg-gray-800 rounded-lg p-4 flex flex-wrap items-center gap-4 justify-between">
      <div>
        <p className="font-medium text-gray-900 dark:text-white">{game.opponentName}</p>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          You played {game.yourColor === "w" ? "White" : "Black"} ·{" "}
          {formatDate(game.endedAt ?? game.createdAt)} ·{" "}
          {formatTimeControl(game.timeControlMs, game.incrementMs)} · {game.moves} moves
        </p>
      </div>
      <div className="flex items-center gap-4">
        <span className={`text-sm font-medium ${resultClasses(game)}`}>{resultLabel(game)}</span>
        {game.result && (
          <button
            type="button"
            onClick={copySummary}
            aria-live="polite"
            className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
          >
            {copied ? "Copied!" : "Copy summary"}
          </button>
        )}
        <Link
          to={`/game/${game.id}`}
          className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
        >
          View game
        </Link>
      </div>
    </li>
  );
}

const FILTERS: { value: HistoryFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "wins", label: "Wins" },
  { value: "losses", label: "Losses" },
  { value: "draws", label: "Draws" },
];

export default function History() {
  const { user, games: initialGames, hasMore: initialHasMore } = useLoaderData<typeof loader>();
  const [games, setGames] = useState(initialGames);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [search, setSearch] = useState("");
  const [date, setDate] = useState<HistoryDateRange>("all");
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const visible = filterHistorySearch(filterHistory(games, filter), search, date);

  const loadMore = async () => {
    setLoadingMore(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/games/history?offset=${games.length}&limit=20`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { games: HistoryGame[]; hasMore: boolean };
      setGames((prev) => [...prev, ...data.games]);
      setHasMore(data.hasMore);
    } catch {
      setLoadError('Could not load more games.');
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
      <div className="max-w-3xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Game history</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {user.name} · {user.email}
            </p>
          </div>
          <Link
            to="/play"
            className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
          >
            Play Quick Play
          </Link>
        </header>

        {games.length === 0 ? (
          <div className="bg-white dark:bg-gray-800 rounded-lg p-8 text-center">
            <p className="text-gray-600 dark:text-gray-400 mb-4">No games yet.</p>
            <Link
              to="/play"
              className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
            >
              Play your first game
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => setFilter(f.value)}
                  className={`px-3 py-1 text-sm rounded-full ${
                    filter === f.value
                      ? "bg-blue-600 text-white"
                      : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700"
                  }`}
                >
                  {f.label}
                </button>
              ))}
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search opponent"
                aria-label="Search opponent"
                className="px-3 py-1 text-sm rounded-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300"
              />
              <select
                value={date}
                onChange={(e) => setDate(e.target.value as HistoryDateRange)}
                aria-label="Filter by date"
                className="px-3 py-1 text-sm rounded-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300"
              >
                <option value="all">All time</option>
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="year">This year</option>
              </select>
            </div>
            {visible.length === 0 ? (
              <div className="bg-white dark:bg-gray-800 rounded-lg p-8 text-center">
                <p className="text-gray-600 dark:text-gray-400 mb-4">No games match this filter.</p>
                <button
                  type="button"
                  onClick={() => setFilter("all")}
                  className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Show all
                </button>
              </div>
            ) : (
              <ul className="space-y-3">
                {visible.map((game) => (
                  <HistoryRow key={game.id} game={game} />
                ))}
              </ul>
            )}
            {hasMore && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="text-sm text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                >
                  {loadingMore ? 'Loading…' : 'Load more'}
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
          </>
        )}
      </div>
    </main>
  );
}