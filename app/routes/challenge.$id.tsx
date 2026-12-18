// app/routes/challenge.$id.tsx
// The challenge lobby — the page between "create game" and the board.
//
// • A seat holder (the creator, or anyone rejoining with their handle/session)
//   lands on the invite surface: share link + copy, QR, seat slots, CANCEL.
// • A seatless visitor (opened the shared link) sees a JOIN THE GAME screen;
//   the WebSocket — and therefore the seat claim — only starts on that click,
//   so merely opening the link never consumes the open seat.
//
// Both views auto-advance to /game/:id the moment both seats are filled.
// Seat handles are NEVER rendered or returned by the loader: they are the
// re-seat credential, and the DO hands each socket only its own.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLoaderData, useNavigate } from 'react-router';
import { env } from 'cloudflare:workers';
import type { Route } from './+types/challenge.$id';
import { getSessionFromCookie, verifySession } from '../lib/auth';
import { useGameWebSocket } from '../hooks/useGameWebSocket';
import { ensurePlayerId, readPlayerId, writePlayerId } from '../lib/game-seat';
import { QrCode } from '../components/QrCode';
import { Toast } from '../components/Toast';
import { copyText } from '../lib/share';
import { formatTimeControl, speedName } from '../lib/time-controls';
import type { GameState } from '../lib/protocol';

export async function loader({ params, request }: Route.LoaderArgs) {
  const gameId = params.id!;
  const game = await env.DB
    .prepare(
      "SELECT g.id, g.white_user_id, g.black_user_id, g.time_control_ms, g.increment_ms, g.status, ww.name AS white_name, ww.avatar_url AS white_avatar, bw.name AS black_name, bw.avatar_url AS black_avatar FROM games g LEFT JOIN users ww ON ww.id = g.white_user_id LEFT JOIN users bw ON bw.id = g.black_user_id WHERE g.id = ?",
    )
    .bind(gameId)
    .first<{
      id: string;
      white_user_id: number | null;
      black_user_id: number | null;
      time_control_ms: number;
      increment_ms: number | null;
      status: string;
      white_name: string | null;
      white_avatar: string | null;
      black_name: string | null;
      black_avatar: string | null;
    }>();
  if (!game) throw new Response('Game not found', { status: 404 });

  let userId: number | null = null;
  const token = getSessionFromCookie(request.headers.get('Cookie'));
  if (token) {
    try {
      const payload = await verifySession(token, env.AUTH_SECRET);
      const id = Number(payload.sub);
      if (Number.isInteger(id)) userId = id;
    } catch {
      userId = null;
    }
  }

  const yourColor: 'w' | 'b' | null =
    userId == null
      ? null
      : userId === game.white_user_id ? 'w' : userId === game.black_user_id ? 'b' : null;

  return {
    gameId: game.id,
    yourColor,
    userId,
    status: game.status,
    timeControlMs: game.time_control_ms,
    incrementMs: game.increment_ms ?? 0,
    whiteName: game.white_name,
    whiteAvatar: game.white_avatar,
    blackName: game.black_name,
    blackAvatar: game.black_avatar,
    whiteUserId: game.white_user_id,
    blackUserId: game.black_user_id,
  };
}

export default function ChallengeLobby() {
  const initial = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const gameId = initial.gameId;

  // Seat identity: a session-owned seat, or a stored per-game handle.
  const [playerId, setPlayerId] = useState(() =>
    typeof window === 'undefined' ? '' : readPlayerId(gameId) ?? '',
  );
  const [joined, setJoined] = useState(initial.yourColor != null || playerId !== '');
  const [seats, setSeats] = useState<{ w: boolean; b: boolean } | null>(null);
  const [yourColor, setYourColor] = useState<'w' | 'b' | null>(initial.yourColor);
  const [status, setStatus] = useState(initial.status);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const advancedRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const inviteUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/challenge/${gameId}` : '';
  const bothSeated = seats != null && seats.w && seats.b;

  // A finished game's canonical board still lives at /game/:id.
  useEffect(() => {
    if (initial.status === 'finished') {
      navigate(`/game/${gameId}`, { replace: true });
    }
  }, [initial.status, gameId, navigate]);

  const { close } = useGameWebSocket({
    gameId,
    playerId,
    userId: initial.userId,
    enabled: joined,
    onState: (state: GameState) => {
      setSeats(state.seats);
      setStatus(state.status);
      if (state.yourColor) setYourColor(state.yourColor);
      // Persist this socket's own handle so the board page (and a reconnect)
      // re-seats. No setPlayerId here — that would churn the socket open and
      // closed mid-handoff; the game page reads the handle fresh on mount.
      if (state.yourHandle && state.yourHandle !== readPlayerId(gameId)) {
        writePlayerId(gameId, state.yourHandle);
      }
      if (state.status === 'finished') {
        navigate(`/game/${gameId}`, { replace: true });
        return;
      }
      if (state.seats.w && state.seats.b && state.yourColor) advance();
    },
    onMove: () => {},
    onClock: () => {},
    onGameOver: (payload) => {
      setStatus('finished');
      if (payload.result === 'abandoned') setCancelled(true);
    },
    onError: (code, message) => setToast(`${code}: ${message}`),
    onRematchReady: () => {},
  });

  const advance = useCallback(() => {
    if (advancedRef.current) return;
    advancedRef.current = true;
    // Release the seat BEFORE the board page connects and wait for the server
    // to acknowledge it: the DO refuses a seat claim while a socket still holds
    // it live, so a fast navigate would leave the board page spectating.
    void close().then(() => {
      if (mountedRef.current) navigate(`/game/${gameId}?from=lobby`, { replace: true });
    });
  }, [gameId, navigate, close]);

  const joinGame = () => {
    if (joined) return;
    // The handle only exists once the player commits to the seat.
    setPlayerId(ensurePlayerId(gameId));
    setJoined(true);
  };

  const cancelGame = async () => {
    setCancelling(true);
    try {
      const res = await fetch(`/api/games/${gameId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId }),
      });
      if (!res.ok && res.status !== 404) {
        setCancelling(false);
        setConfirmCancel(false);
        setToast('Could not cancel the game — try again.');
        return;
      }
    } catch {
      // Network failure: leave the page so the creator is never stuck here.
    }
    window.location.href = '/';
  };

  const copyLink = async () => {
    await copyText(inviteUrl);
    setCopied(true);
    window.setTimeout(() => {
      if (mountedRef.current) setCopied(false);
    }, 1500);
  };

  const shareLink = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Play chess', text: 'Join my chess game', url: inviteUrl });
        return;
      } catch {
        // dismissed share sheet — fall through to copy
      }
    }
    await copyLink();
  };

  const timeControl = formatTimeControl(initial.timeControlMs, initial.incrementMs);

  if (cancelled) {
    return (
      <main className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
        <div className="max-w-md mx-auto pt-16 text-center space-y-4">
          <h1 className="2xl font-bold text-gray-900 dark:text-white">Game cancelled</h1>
          <p className="text-gray-600 dark:text-gray-400">The opponent cancelled this game.</p>
          <Link to="/" className="inline-block px-5 py-2.5 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700">
            Back to home
          </Link>
        </div>
      </main>
    );
  }

  // Seatless visitor: the join screen — no share URL leaks here.
  if (!joined) {
    const hostName =
      initial.whiteUserId != null ? initial.whiteName : initial.blackName;
    return (
      <main className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
        <div className="max-w-md mx-auto pt-10 space-y-5">
          <div className="text-center space-y-1">
            <div className="text-4xl" aria-hidden>♟</div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
              {hostName ? `${hostName} invited you to play` : "You're invited to play"}
            </h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">Chess</p>
          </div>

          <div className="flex items-center gap-4 bg-gray-800 rounded-xl p-4">
            <div className="text-3xl" aria-hidden>♞</div>
            <div>
              <div className="font-semibold text-gray-100">{timeControl}</div>
              <div className="text-sm text-gray-400">{speedName(initial.timeControlMs)}</div>
            </div>
          </div>

          <button
            type="button"
            onClick={joinGame}
            className="w-full py-4 text-lg font-semibold bg-blue-600 text-white rounded-xl hover:bg-blue-700 flex items-center justify-center gap-2"
          >
            <span aria-hidden>▶</span> JOIN THE GAME
          </button>
          <p className="text-center">
            <Link to="/" className="text-sm text-gray-500 dark:text-gray-400 hover:underline">
              Not now
            </Link>
          </p>
        </div>
        <Toast message={toast} onDismiss={() => setToast(null)} />
      </main>
    );
  }

  // Joined but the open seat belongs to someone else (another tab, or a
  // spectator who clicked JOIN after the seats filled).
  if (yourColor == null && bothSeated) {
    return (
      <main className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
        <div className="max-w-md mx-auto pt-16 text-center space-y-4">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Both seats are taken</h1>
          <p className="text-gray-600 dark:text-gray-400">
            You can still watch the game from the board.
          </p>
          <Link
            to={`/game/${gameId}`}
            className="inline-block px-5 py-2.5 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700"
          >
            Open board
          </Link>
        </div>
        <Toast message={toast} onDismiss={() => setToast(null)} />
      </main>
    );
  }

  // Seat holder: the invite surface.
  const waitingForOpponent = !bothSeated;
  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
      <div className="max-w-2xl mx-auto space-y-4">
        <header className="space-y-1">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Challenge</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Share the link — the game starts when your friend joins.
          </p>
        </header>

        <div className="flex flex-wrap items-center gap-4 bg-gray-800 rounded-xl p-4">
          <div className="text-3xl" aria-hidden>{initial.timeControlMs === 0 ? '☕' : '♞'}</div>
          <div className="flex-1">
            <div className="font-semibold text-gray-100">{timeControl}</div>
            <div className="text-sm text-gray-400">{speedName(initial.timeControlMs)}</div>
          </div>
          <div className="text-right text-green-400">
            <div className="font-medium">{yourColor === 'b' ? 'Black' : yourColor === 'w' ? 'White' : '—'}</div>
            <div className="text-sm">Casual</div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <section className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-4 space-y-3">
            <h2 className="font-medium text-gray-900 dark:text-white">To invite someone to play, give them this link</h2>
            <div className="flex gap-2">
              <input
                readOnly
                value={inviteUrl}
                aria-label="Invite link"
                className="flex-1 min-w-0 px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-gray-50 dark:bg-gray-700 text-gray-700 dark:text-gray-200"
              />
              <button
                type="button"
                onClick={copyLink}
                className="px-3 py-2 text-sm font-medium bg-gray-100 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:border-blue-400"
              >
                {copied ? '✓ Copied' : 'Copy'}
              </button>
            </div>
            <button
              type="button"
              onClick={shareLink}
              className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
            >
              Share…
            </button>
          </section>

          <section className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-4 space-y-3">
            <h2 className="font-medium text-gray-900 dark:text-white">Or let them scan this QR code</h2>
            <div className="flex justify-center py-2">
              <QrCode value={inviteUrl} />
            </div>
          </section>
        </div>

        <section className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-4 space-y-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center text-lg" aria-hidden>
              {yourColor === 'b' ? '♚' : '♔'}
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-medium text-gray-900 dark:text-white">
                You <span className="text-gray-500 dark:text-gray-400">({yourColor === 'b' ? 'Black' : 'White'})</span>
              </div>
            </div>
            <span className="h-2.5 w-2.5 rounded-full bg-green-500" aria-label="Seat taken" />
          </div>
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-gray-200 dark:bg-gray-600 flex items-center justify-center text-lg" aria-hidden>
              {yourColor === 'b' ? '♔' : '♚'}
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-medium text-gray-900 dark:text-white">
                {bothSeated ? 'Opponent' : 'Waiting for an opponent…'}
              </div>
            </div>
            {waitingForOpponent && (
              <span className="h-2.5 w-2.5 rounded-full bg-gray-400 animate-pulse" aria-label="Seat empty" />
            )}
          </div>
        </section>

        <div className="flex items-center justify-between gap-4 pt-2">
          <p className="text-sm text-gray-500 dark:text-gray-400" role="status">
            {status === 'waiting' && waitingForOpponent
              ? 'Waiting for your friend to join…'
              : bothSeated
                ? 'Starting the game…'
                : ''}
          </p>
          {confirmCancel ? (
            <span className="flex items-center gap-3">
              <button
                type="button"
                onClick={cancelGame}
                disabled={cancelling}
                className="px-4 py-2 text-sm font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                {cancelling ? 'Cancelling…' : 'Yes, cancel the game'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmCancel(false)}
                className="text-sm text-gray-500 dark:text-gray-400 hover:underline"
              >
                Keep waiting
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmCancel(true)}
              className="px-4 py-2 text-sm font-medium text-red-600 dark:text-red-400 border border-red-300 dark:border-red-700 rounded-lg hover:border-red-500"
            >
              ✕ CANCEL
            </button>
          )}
        </div>
      </div>
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </main>
  );
}