// app/routes/profile.tsx
// GET /profile — protected: requires a valid session cookie.
import { Form, Link, redirect, useLoaderData } from "react-router";
import { env } from "cloudflare:workers";
import type { Route } from "./+types/profile";
import { getSessionFromCookie, verifySession } from "../lib/auth";
import { getGameStats, getHistoryPage, type HistoryGame } from "../lib/game-history";

interface SessionUser {
  sub: string;
  email: string;
  name: string;
  avatar: string;
}

export async function loader({ request }: Route.LoaderArgs) {
  const token = getSessionFromCookie(request.headers.get("Cookie"));

  let user: SessionUser | null = null;
  if (token) {
    try {
      const payload = await verifySession(token, env.AUTH_SECRET);
      user = {
        sub: payload.sub,
        email: payload.email,
        name: payload.name,
        avatar: payload.avatar,
      };
    } catch {
      user = null; // expired or tampered token
    }
  }

  if (!user) {
    throw redirect(`/auth/google?redirect=${encodeURIComponent("/profile")}`);
  }
  const userId = Number(user.sub);
  if (!Number.isInteger(userId)) throw redirect(`/auth/google?redirect=${encodeURIComponent("/profile")}`);
  const stats = await getGameStats(env.DB, userId);
  const { games: recent } = await getHistoryPage(env.DB, userId, 5, 0);
  return { user, stats, recent };
}

function recentResultLabel(game: HistoryGame): string {
  if (game.result === 'white' || game.result === 'black') {
    const won =
      (game.result === 'white' && game.yourColor === 'w') ||
      (game.result === 'black' && game.yourColor === 'b');
    return won ? 'Won' : 'Lost';
  }
  if (game.result === 'draw') return 'Draw';
  if (game.result === 'abandoned') return 'Abandoned';
  return 'In progress';
}

export default function Profile() {
  const { user, stats, recent } = useLoaderData<typeof loader>();
  return (
    <div className="max-w-md mx-auto py-12">
      <h1 className="text-2xl font-bold mb-4">Profile</h1>
      <div className="border rounded p-6">
        {user.avatar ? (
          <img
            src={user.avatar}
            alt={user.name}
            className="w-20 h-20 rounded mx-auto mb-4"
          />
        ) : null}
        <h2 className="text-xl mb-2">{user.name}</h2>
        <p className="text-gray-600 mb-4">{user.email}</p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="border rounded-lg p-3 text-center">
            <div className="text-xl font-bold">{stats.total}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">Games</div>
          </div>
          <div className="border rounded-lg p-3 text-center">
            <div className="text-xl font-bold">{stats.wins}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">Wins</div>
          </div>
          <div className="border rounded-lg p-3 text-center">
            <div className="text-xl font-bold">{stats.losses}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">Losses</div>
          </div>
          <div className="border rounded-lg p-3 text-center">
            <div className="text-xl font-bold">{stats.draws}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">Draws</div>
          </div>
          <div className="border rounded-lg p-3 text-center">
            <div className="text-xl font-bold">{stats.abandoned}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">Abandoned</div>
          </div>
        </div>
        <p className="text-center text-sm text-gray-600 dark:text-gray-400 mt-2">
          {stats.winRate !== null ? `${stats.winRate}% win rate` : 'No decided games yet'}
          {stats.abandoned > 0 ? ` · ${stats.abandoned} abandoned` : ''}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="border rounded-lg p-3 text-center">
            <div className="text-base font-medium text-gray-900 dark:text-white">Rapid</div>
            <div className="text-3xl font-bold">{stats.poolStats?.['5+0'] || 0}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">games</div>
          </div>
          <div className="border rounded-lg p-3 text-center">
            <div className="text-base font-medium text-gray-900 dark:text-white">Blitz</div>
            <div className="text-3xl font-bold">{stats.poolStats?.['10+0'] || 0}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">games</div>
          </div>
          <div className="border rounded-lg p-3 text-center">
            <div className="text-base font-medium text-gray-900 dark:text-white">Bullet</div>
            <div className="text-3xl font-bold">{stats.poolStats?.['1+0'] || 0}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">games</div>
          </div>
        </div>
        {recent.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-semibold mb-2">Recent games</h3>
            <ul className="space-y-2">
              {recent.map((game) => (
                <li key={game.id} className="flex items-center justify-between gap-3 text-sm">
                  <Link to={`/game/${game.id}`} className="hover:underline">
                    {game.opponentName} · {game.yourColor === 'w' ? 'White' : 'Black'} ·{' '}
                    {game.moves} moves
                  </Link>
                  <span className="text-gray-500 dark:text-gray-400">
                    {recentResultLabel(game)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <Link to="/" className="text-sm text-gray-600 dark:text-gray-400 hover:underline">
              &larr; Create a game
            </Link>
            <Link
              to="/history"
              className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
            >
              Game history
            </Link>
            <Link
              to="/live"
              className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
            >
              Live games
            </Link>
          </div>
          <Form method="post" action="/auth/logout">
            <button type="submit" className="btn btn-primary">
              Logout
            </button>
          </Form>
        </div>
      </div>
    </div>
  );
}
