import { Link, useLoaderData } from 'react-router';
import { env } from 'cloudflare:workers';
import type { Route } from './+types/home';
import { CreateGameForm } from '../components/CreateGameForm';
import { AuthButton, type SessionUser } from '../components/AuthButton';
import { getSessionFromCookie, verifySession } from '../lib/auth';
import { getLiveGamesPage, type LiveGame } from '../lib/game-history';
import { formatTimeControl } from '../lib/time-controls';

const NO_USER = { user: null, recentGames: [] as LiveGame[] } as const;

export async function loader({ request }: Route.LoaderArgs) {
  const token = getSessionFromCookie(request.headers.get('Cookie'));
  if (!token) return NO_USER;
  try {
    const payload = await verifySession(token, env.AUTH_SECRET);
    const user: SessionUser = { sub: payload.sub, email: payload.email, name: payload.name, avatar: payload.avatar };
    // Best-effort recent strip: a DB hiccup must not break the landing.
    let recentGames: LiveGame[] = [];
    try {
      const page = await getLiveGamesPage(env.DB, Number(payload.sub), 3, 0);
      recentGames = page.games;
    } catch {
      recentGames = [];
    }
    return { user, recentGames };
  } catch {
    return NO_USER;
  }
}

export default function Home() {
  const { user, recentGames } = useLoaderData<typeof loader>();
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <AuthButton user={user} />
      <main className="max-w-5xl mx-auto px-4 py-16 space-y-10">
        <header className="text-center space-y-4">
          <h1 className="text-4xl md:text-5xl font-bold text-gray-900 dark:text-white">
            Play chess with a friend
          </h1>
          <p className="text-gray-600 dark:text-gray-400 max-w-xl mx-auto">
            Challenge a friend with a shared link, or jump into Quick Play against
            another signed-in player. Unlimited or real-time clocks, your choice of side.
          </p>
          {user && (
            <Link
              to="/play"
              className="inline-flex items-center px-5 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-sm font-medium text-gray-800 dark:text-gray-200 rounded-lg hover:border-blue-400"
            >
              Quick Play — get paired now
            </Link>
          )}
          {!user && (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              <Link to="/auth/google?redirect=/" className="text-blue-600 dark:text-blue-400 hover:underline">
                Sign in with Google
              </Link>{' '}
              to choose your side, play Quick Play, and keep your game history.
            </p>
          )}
        </header>

        <CreateGameForm user={user} />

        {user && recentGames.length > 0 && (
          <section className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Your live games</h2>
              <Link to="/live" className="text-sm text-blue-600 dark:text-blue-400 hover:underline">
                See all
              </Link>
            </div>
            <ul className="space-y-2">
              {recentGames.map((game) => (
                <li key={game.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-gray-800 dark:text-gray-200">
                    vs {game.opponentName} · {game.yourColor === 'w' ? 'White' : 'Black'} ·{' '}
                    {formatTimeControl(game.timeControlMs, game.incrementMs)}
                  </span>
                  <Link
                    to={`/game/${game.id}`}
                    className="text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    {game.status === 'waiting' ? 'Invite' : 'Rejoin'}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <footer className="flex flex-wrap justify-center gap-6 text-sm text-gray-500 dark:text-gray-400">
          {user && (
            <>
              <Link to="/play" className="hover:underline">Quick Play</Link>
              <Link to="/history" className="hover:underline">History</Link>
              <Link to="/live" className="hover:underline">Live games</Link>
              <Link to="/profile" className="hover:underline">Profile</Link>
            </>
          )}
        </footer>
      </main>
    </div>
  );
}