// app/routes/game.$id.tsx
import { Link, useLoaderData, useNavigate } from 'react-router';
import { useState, useCallback, useEffect, useRef } from 'react';
import { Chess } from 'chess.js';
import { env } from 'cloudflare:workers';
import type { Route } from './+types/game.$id';
import { Board } from '../components/Board';
import { GameStatus } from '../components/GameStatus';
import { MovePanel } from '../components/MovePanel';
import { PlayerCard } from '../components/PlayerCard';
import { RematchButton } from '../components/RematchButton';
import { PostGameRecap } from '../components/PostGameRecap';
import { Toast } from '../components/Toast';
import { useGameWebSocket, type DrawMessage } from '../hooks/useGameWebSocket';
import { getSessionFromCookie, verifySession } from '../lib/auth';
import { ensurePlayerId, readPlayerId, writePlayerId } from '../lib/game-seat';
import { materialFromFen } from '../lib/material';
import { playSound } from '../lib/sounds';
import { buildResultSummary, describeResult } from '../lib/share';
import { formatTimeControl } from '../lib/time-controls';
import type { GameState, MoveBroadcast, ClockState, GameOverPayload } from '../lib/protocol';

export async function loader({ params, request }: Route.LoaderArgs) {
  const gameId = params.id!;
  const game = await env.DB
    .prepare(
      "SELECT g.id, g.white_user_id, g.black_user_id, g.time_control_ms, g.increment_ms, g.status, g.fen, g.pgn, g.result, ww.name AS white_name, ww.avatar_url AS white_avatar, bw.name AS black_name, bw.avatar_url AS black_avatar FROM games g LEFT JOIN users ww ON ww.id = g.white_user_id LEFT JOIN users bw ON bw.id = g.black_user_id WHERE g.id = ?",
    )
    .bind(gameId)
    .first<{
      id: string;
      white_user_id: number | null;
      black_user_id: number | null;
      time_control_ms: number;
      increment_ms: number | null;
      status: string;
      fen: string;
      pgn: string;
      result: string | null;
      white_name: string | null;
      white_avatar: string | null;
      black_name: string | null;
      black_avatar: string | null;
    }>();
  if (!game) throw new Response('Game not found', { status: 404 });

  const moveRows = await env.DB
    .prepare('SELECT san, fen_after FROM moves WHERE game_id = ? ORDER BY move_number ASC')
    .bind(gameId)
    .all<{ san: string; fen_after: string }>();

  // Attach the session user id (if any) so the client can join with userId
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
  return {
    gameId: game.id,
    // A guest must never match a null seat user id — that seeded guests as
    // seat owners in the lobby create flow.
    yourColor: userId == null ? null : userId === game.white_user_id ? 'w' : userId === game.black_user_id ? 'b' : null,
    whiteUserId: game.white_user_id,
    blackUserId: game.black_user_id,
    timeControlMs: game.time_control_ms,
    incrementMs: game.increment_ms ?? 0,
    status: game.status,
    fen: game.fen,
    pgn: game.pgn,
    result: game.result,
    whiteName: game.white_name,
    whiteAvatar: game.white_avatar,
    blackName: game.black_name,
    blackAvatar: game.black_avatar,
    history: moveRows.results.map((row) => row.san),
    positions: moveRows.results.map((row) => row.fen_after),
    userId,
  };
}

export default function GamePage() {
  const navigate = useNavigate();
  const initialData = useLoaderData() as {
    gameId: string;
    yourColor: 'w' | 'b' | null;
    whiteUserId: number | null;
    blackUserId: number | null;
    timeControlMs: number;
    incrementMs: number;
    status: string;
    fen: string;
    pgn: string;
    result: string | null;
    whiteName: string | null;
    whiteAvatar: string | null;
    blackName: string | null;
    blackAvatar: string | null;
    history: string[];
    positions: string[];
    userId: number | null;
  };

  const [playerId] = useState(() => (typeof window === 'undefined' ? '' : ensurePlayerId(initialData.gameId)));
  const incrementMs = initialData.incrementMs;

  // The board only renders once the game is full (or finished); a not-yet-full
  // game routes back to the challenge lobby so no one can move solo.
  const [firstState, setFirstState] = useState(false);
  const firstStateRef = useRef(false);
  // Bump to reopen the socket — the handoff from the lobby can race the DO's
  // close processing and arrive unseated: a seat the lobby still holds live
  // makes the board socket spectate. Retry a few times over a few seconds.
  const [attempt, setAttempt] = useState(0);
  const REJOIN_DELAYS_MS = [700, 1200, 1800, 2600];
  const cameFromLobby =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('from');

  const [gameState, setGameState] = useState<GameState>({
    gameId: initialData.gameId,
    fen: initialData.fen,
    pgn: initialData.pgn,
    history: initialData.history,
    positions: initialData.positions,
    turn: 'w',
    timeControlMs: initialData.timeControlMs,
    clock: { whiteMs: initialData.timeControlMs, blackMs: initialData.timeControlMs, activeColor: null, lastUpdate: Date.now() },
    status: initialData.status as any,
    result: (initialData.result as 'white' | 'black' | 'draw' | 'abandoned' | null) ?? undefined,
    whiteUserId: initialData.whiteUserId,
    blackUserId: initialData.blackUserId,
    yourColor: initialData.yourColor, // session users seat instantly; the WS state message seats everyone else
    // Unknown until the first WS state; the board only renders after it.
    seats: { w: false, b: false },
  });

  const [previewFen, setPreviewFen] = useState<string | null>(null);
  const [muted, setMuted] = useState(
    () => typeof window !== 'undefined' && localStorage.getItem('chess.sounds.muted') === '1',
  );
  const [toast, setToast] = useState<string | null>(null);
  const [drawOffer, setDrawOffer] = useState<'w' | 'b' | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [gameOverPayload, setGameOverPayload] = useState<Pick<
    GameOverPayload,
    | 'whiteRatingBefore'
    | 'blackRatingBefore'
    | 'whiteRatingAfter'
    | 'blackRatingAfter'
    | 'whiteRatingDelta'
    | 'blackRatingDelta'
  > | null>(null);

  const toggleMuted = () => {
    setMuted((prev) => {
      const next = !prev;
      localStorage.setItem('chess.sounds.muted', next ? '1' : '0');
      return next;
    });
  };

  const { send: sendGameMessage } = useGameWebSocket({
    gameId: gameState.gameId,
    playerId,
    userId: initialData.userId,
    attempt,
    onState: (state) => {
      setGameState(state);
      // The DO returns only THIS socket's own seat handle; persist it so a
      // reconnect re-seats instead of spectating (scoped to this game).
      if (state.yourHandle && readPlayerId(gameState.gameId) !== state.yourHandle) {
        writePlayerId(gameState.gameId, state.yourHandle);
      }
      if (!firstStateRef.current) {
        firstStateRef.current = true;
        setFirstState(true);
        const fullNow = state.seats.w && state.seats.b;
        if (!fullNow && state.status !== 'finished') {
          // Not everyone is in: this game belongs in the lobby. Replaces the
          // direct-link and refresh path too.
          navigate(`/challenge/${state.gameId}`, { replace: true });
          return;
        }
        if (state.yourColor == null && cameFromLobby && attempt < REJOIN_DELAYS_MS.length) {
          window.setTimeout(() => setAttempt((n) => n + 1), REJOIN_DELAYS_MS[attempt]);
        }
      }
    },
    onMove: (move) => {
      setPreviewFen(null);
      setGameState(prev => ({ ...prev, fen: move.fen, turn: move.turn, clock: move.clock, moveNumber: move.moveNumber, history: move.history, positions: move.positions }));
      // Sounds play for every socket — both players hear every move.
      try {
        if (new Chess(move.fen).inCheck()) playSound('check', muted);
        else playSound(move.san.includes('x') ? 'capture' : 'move', muted);
      } catch {
        playSound(move.san.includes('x') ? 'capture' : 'move', muted);
      }
    },
    onClock: (clock) => setGameState(prev => ({ ...prev, clock })),
    onGameOver: (payload) => {
      setGameState(prev => ({
        ...prev,
        fen: payload.finalFen,
        pgn: payload.finalPgn,
        status: 'finished',
        result: payload.result,
      }));
      setGameOverPayload({
        whiteRatingBefore: payload.whiteRatingBefore,
        blackRatingBefore: payload.blackRatingBefore,
        whiteRatingAfter: payload.whiteRatingAfter,
        blackRatingAfter: payload.blackRatingAfter,
        whiteRatingDelta: payload.whiteRatingDelta,
        blackRatingDelta: payload.blackRatingDelta,
      });
      playSound('gameEnd', muted);
    },
    onError: (code, message) => setToast(`${code}: ${message}`),
    onDraw: (msg: DrawMessage) => {
      if (msg.type === 'draw_offer') setDrawOffer(msg.from);
      else setDrawOffer(null); // accept / decline / cancel all close the offer
    },
    onRematchReady: () => {},
  });

  const handleMove = useCallback((from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => {
    sendGameMessage({ type: 'move', from, to, promotion });
  }, [sendGameMessage]);

  const handleRematch = useCallback(() => {
    sendGameMessage({ type: 'rematch' });
  }, [sendGameMessage]);

  const [linkCopied, setLinkCopied] = useState(false);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
  };

  const copyLink = async () => {
    // The challenge page is the canonical invite/rejoin link.
    await copyText(`${window.location.origin}/challenge/${gameState.gameId}`);
    setLinkCopied(true);
    window.setTimeout(() => setLinkCopied(false), 1500);
  };

  const [summaryCopied, setSummaryCopied] = useState(false);
  const [shareState, setShareState] = useState<'idle' | 'shared' | 'copied'>('idle');

  const copySummary = async () => {
    await copyText(
      buildResultSummary(
        gameState.result,
        gameState.yourColor,
        gameState.history.length,
        gameState.timeControlMs,
        incrementMs,
        window.location.href,
      ),
    );
    setSummaryCopied(true);
    window.setTimeout(() => setSummaryCopied(false), 1500);
  };

  const shareGame = async () => {
    const summary = buildResultSummary(
      gameState.result,
      gameState.yourColor,
      gameState.history.length,
      gameState.timeControlMs,
      incrementMs,
      window.location.href,
    );
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Chess game', text: summary });
        setShareState('shared');
        window.setTimeout(() => setShareState('idle'), 2000);
        return;
      } catch {
        // Fall through to copying when the share sheet is dismissed/unavailable.
      }
    }
    await copyText(summary);
    setShareState('copied');
    window.setTimeout(() => setShareState('idle'), 2000);
  };

  const material = materialFromFen(previewFen ?? gameState.fen);
  const yourColor = gameState.yourColor;
  // Bottom card is yours (White for spectators); the top card is the opponent.
  const ownSeat: 'w' | 'b' = yourColor === 'b' ? 'b' : 'w';

  // No playable board until the game is full (or finished): a not-yet-full
  // game replaces-redirects to the lobby once the first state arrives, so
  // nobody — including old direct links and refreshes — can move solo.
  if (!firstState) {
    return (
      <main className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center p-4">
        <p className="text-sm text-gray-500 dark:text-gray-400">Connecting to the game…</p>
      </main>
    );
  }
  if (!(gameState.seats.w && gameState.seats.b) && gameState.status !== 'finished') {
    return (
      <main className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center p-4">
        <p className="text-sm text-gray-500 dark:text-gray-400">Waiting for your opponent…</p>
      </main>
    );
  }

  const seatCard = (seat: 'w' | 'b') => (
    <PlayerCard
      seat={seat}
      name={seat === 'w' ? initialData.whiteName || 'White' : initialData.blackName || 'Black'}
      avatarUrl={seat === 'w' ? initialData.whiteAvatar : initialData.blackAvatar}
      isYou={yourColor === seat}
      clock={gameState.clock}
      timeControlMs={gameState.timeControlMs}
      captured={seat === 'w' ? material.captured.w : material.captured.b}
      advantage={seat === 'w' ? material.advantage : -material.advantage}
      active={gameState.status !== 'finished' && gameState.turn === seat}
    />
  );

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
      <div className="max-w-5xl mx-auto space-y-4">
        <div className="flex flex-wrap justify-center gap-4">
          <button
            type="button"
            onClick={copyLink}
            className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
          >
            {linkCopied ? 'Copied!' : 'Copy link'}
          </button>
          {initialData.userId && (
            <Link
              to="/history"
              className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
            >
              Game history
            </Link>
          )}
          <button
            type="button"
            onClick={toggleMuted}
            aria-pressed={muted}
            className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
          >
            {muted ? 'Sound off' : 'Sound on'}
          </button>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
          <div className="space-y-4">
            <Board
              gameState={gameState}
              onMove={handleMove}
              fen={previewFen ?? undefined}
              readOnly={previewFen !== null || yourColor == null}
            />

            <GameStatus gameState={gameState} yourColor={yourColor} />

            {yourColor && gameState.status !== 'finished' && (
              <div className="flex flex-wrap justify-center gap-2">
                {drawOffer === null && (
                  <button
                    type="button"
                    onClick={() => sendGameMessage({ type: 'draw_offer' })}
                    className="px-3 py-1 text-sm rounded border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-blue-400"
                  >
                    Offer draw
                  </button>
                )}
                {drawOffer !== null && drawOffer !== yourColor && (
                  <>
                    <button
                      type="button"
                      onClick={() => sendGameMessage({ type: 'draw_accept' })}
                      className="px-3 py-1 text-sm rounded bg-blue-600 text-white hover:bg-blue-700"
                    >
                      Accept draw
                    </button>
                    <button
                      type="button"
                      onClick={() => sendGameMessage({ type: 'draw_decline' })}
                      className="px-3 py-1 text-sm rounded border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-blue-400"
                    >
                      Decline
                    </button>
                  </>
                )}
                {drawOffer === yourColor && (
                  <span className="px-3 py-1 text-sm text-gray-500 dark:text-gray-400">
                    Draw offer sent —{' '}
                    <button type="button" onClick={() => sendGameMessage({ type: 'draw_cancel' })} className="text-blue-600 dark:text-blue-400 hover:underline">
                      withdraw
                    </button>
                  </span>
                )}
                {confirmResign ? (
                  <>
                    <button
                      type="button"
                      onClick={() => sendGameMessage({ type: 'resign' })}
                      className="px-3 py-1 text-sm rounded bg-red-600 text-white hover:bg-red-700"
                    >
                      Confirm resign
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResign(false)}
                      className="px-3 py-1 text-sm rounded border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300"
                    >
                      Keep playing
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmResign(true)}
                    className="px-3 py-1 text-sm rounded border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-red-400"
                  >
                    Resign
                  </button>
                )}
              </div>
            )}

            {gameState.result && (
              <div className="bg-white dark:bg-gray-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold">
                    {describeResult(gameState.result, yourColor)}
                  </div>
                  <div className="text-sm text-gray-500 dark:text-gray-400">
                    {gameState.history.length} moves · {formatTimeControl(gameState.timeControlMs, incrementMs)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={copySummary}
                  className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {summaryCopied ? 'Copied!' : 'Copy summary'}
                </button>
                <button
                  type="button"
                  onClick={shareGame}
                  className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {shareState === 'shared' ? 'Shared!' : shareState === 'copied' ? 'Copied!' : 'Share'}
                </button>
              </div>
            )}
            {gameOverPayload && (
              <PostGameRecap
                gameState={{ result: gameState.result!, yourColor: yourColor }}
                payload={gameOverPayload}
              />
            )}
          </div>

          <div className="space-y-3">
            {seatCard(ownSeat === 'w' ? 'b' : 'w')}
            <MovePanel
              history={gameState.history}
              positions={gameState.positions}
              result={gameState.result}
              timeControlMs={gameState.timeControlMs}
              gameId={gameState.gameId}
              previewFen={previewFen}
              onPreviewFen={setPreviewFen}
            />
            {seatCard(ownSeat)}
          </div>
        </div>

        {yourColor == null && gameState.status !== 'finished' && (
          <p className="text-center text-sm text-gray-500 dark:text-gray-400">
            {cameFromLobby && attempt < REJOIN_DELAYS_MS.length
              ? 'Joining the game…'
              : "You're watching — both seats are taken."}
          </p>
        )}

        {gameState.status === 'finished' && (
          <div className="flex justify-center">
            <RematchButton onRematch={handleRematch} />
          </div>
        )}
      </div>
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </main>
  );
}