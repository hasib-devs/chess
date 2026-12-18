// app/components/PostGameRecap.tsx
// Shows the post-game rating recap after a rated Quick Play game.
// Displays “You gained/lost X rating” with before/after values for both players.
import type { GameOverPayload } from '../lib/protocol';

interface PostGameRecapProps {
  gameState: { result: 'white' | 'black' | 'draw' | 'abandoned' | null; yourColor: 'w' | 'b' | null };
  payload: Pick<
    GameOverPayload,
    | 'whiteRatingBefore'
    | 'blackRatingBefore'
    | 'whiteRatingAfter'
    | 'blackRatingAfter'
    | 'whiteRatingDelta'
    | 'blackRatingDelta'
  >;
}

export function PostGameRecap({ gameState, payload }: PostGameRecapProps) {
  const { result, yourColor } = gameState;
  if (!result || result === 'abandoned') return null;
  if (
    payload.whiteRatingBefore === undefined ||
    payload.blackRatingBefore === undefined ||
    payload.whiteRatingAfter === undefined ||
    payload.blackRatingAfter === undefined
  ) {
    return null;
  }

  const isWhite = yourColor === 'w';
  const before = isWhite ? payload.whiteRatingBefore : payload.blackRatingBefore;
  const after = isWhite ? payload.whiteRatingAfter : payload.blackRatingAfter;
  const delta = isWhite ? payload.whiteRatingDelta : payload.blackRatingDelta;
  const opponentBefore = isWhite ? payload.blackRatingBefore : payload.whiteRatingBefore;
  const opponentAfter = isWhite ? payload.blackRatingAfter : payload.whiteRatingAfter;

  const won =
    (result === 'white' && isWhite) || (result === 'black' && !isWhite);
  const lost =
    (result === 'white' && !isWhite) || (result === 'black' && isWhite);
  const drew = result === 'draw';

  const sign = delta! > 0 ? '+' : delta! < 0 ? '−' : '';
  const deltaColor =
    delta! > 0 ? 'text-green-600 dark:text-green-400' : delta! < 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-600 dark:text-gray-400';

  let outcome = 'Draw';
  if (won) outcome = 'You won!';
  else if (lost) outcome = 'You lost.';

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg p-6 mb-4 border border-gray-200 dark:border-gray-700">
      <h3 className="text-lg font-bold mb-2 text-gray-900 dark:text-white">Game over</h3>
      <div className="text-xl font-semibold mb-1">{outcome}</div>
      <div className={`text-3xl font-bold mb-4 ${deltaColor}`}>
        {delta != null ? `${sign}${delta} rating` : 'No rating change'}
      </div>

      <div className="grid grid-cols-2 gap-4 mb-4">
        <div className="border rounded p-3 text-center">
          <div className="text-sm text-gray-500 dark:text-gray-400">You</div>
          <div className="text-lg font-bold">{before}</div>
          <div className="text-xs text-gray-500 dark:text-gray-400">→ {after}</div>
        </div>
        <div className="border rounded p-3 text-center">
          <div className="text-sm text-gray-500 dark:text-gray-400">Opponent</div>
          <div className="text-lg font-bold">{opponentBefore}</div>
          <div className="text-xs text-gray-500 dark:text-gray-400">→ {opponentAfter}</div>
        </div>
      </div>

      <p className="text-sm text-gray-600 dark:text-gray-400 text-center">
        Rated {won ? 'win' : lost ? 'loss' : 'draw'}. Ratings update after every rated Quick Play game.
      </p>
    </div>
  );
}
