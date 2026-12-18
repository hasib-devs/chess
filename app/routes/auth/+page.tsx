// GET /auth — bookmarkable sign-in page for guests; signed-in users are
// redirected to /profile. Sign-in itself happens on /auth/google.
import { Link, redirect } from 'react-router';
import { env } from 'cloudflare:workers';
import type { Route } from './+types/+page';
import { GoogleIcon, type SessionUser } from '../../components/AuthButton';
import { getSessionFromCookie, verifySession } from '../../lib/auth';

const NO_USER = { user: null } as const;

export async function loader({ request }: Route.LoaderArgs) {
  const token = getSessionFromCookie(request.headers.get('Cookie'));
  if (!token) return { user: null };

  let user: SessionUser | null = null;
  try {
    const payload = await verifySession(token, env.AUTH_SECRET);
    user = { sub: payload.sub, email: payload.email, name: payload.name, avatar: payload.avatar };
  } catch {
    user = null; // invalid or expired token — treat as guest
  }

  if (user) throw redirect('/profile');
  return { user: null };
}

export default function AuthPage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
      <div className="w-full max-w-sm bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8 text-center">
        <h1 className="text-2xl font-bold mb-2 text-gray-900 dark:text-white">Sign in</h1>
        <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
          Sign in with Google to track your games. You can also keep playing as a guest.
        </p>
        <Link
          to="/auth/google?redirect=/"
          className="inline-flex w-full items-center justify-center gap-2 px-4 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors"
        >
          <GoogleIcon />
          <span>Sign in with Google</span>
        </Link>
        <Link to="/" className="mt-4 inline-block text-sm text-gray-500 dark:text-gray-400 hover:underline">
          &larr; Back to game
        </Link>
      </div>
    </main>
  );
}