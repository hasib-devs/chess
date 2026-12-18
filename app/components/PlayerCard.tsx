// app/components/PlayerCard.tsx
// One side of the board: avatar + name, seat clock, captured pieces and
// material advantage. The active seat is highlighted while it is their turn.
import { Clock } from './Clock';
import type { ClockState } from '../lib/protocol';

const GLYPHS: Record<string, string> = {
  P: '♙', N: '♘', B: '♗', R: '♖', Q: '♕', K: '♔',
};

interface PlayerCardProps {
  seat: 'w' | 'b';
  name: string;
  avatarUrl?: string | null;
  isYou: boolean;
  clock: ClockState;
  timeControlMs: number;
  /** Pieces this seat has captured (opponent glyphs). */
  captured: string[];
  /** Material advantage from this seat's point of view, in pawns. */
  advantage: number;
  active: boolean;
}

export function PlayerCard({
  seat,
  name,
  avatarUrl,
  isYou,
  clock,
  timeControlMs,
  captured,
  advantage,
  active,
}: PlayerCardProps) {
  return (
    <div
      className={`flex items-center gap-3 bg-white dark:bg-gray-800 rounded-lg p-3 border ${
        active ? 'border-blue-500' : 'border-gray-200 dark:border-gray-700'
      }`}
    >
      {avatarUrl ? (
        <img src={avatarUrl} alt="" className="h-10 w-10 rounded-full" />
      ) : (
        <div
          aria-hidden
          className="h-10 w-10 rounded-full bg-gray-200 dark:bg-gray-600 flex items-center justify-center text-lg"
        >
          {seat === 'w' ? '♔' : '♚'}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-medium text-gray-900 dark:text-white truncate">{name}</span>
          {isYou && (
            <span className="text-xs px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300">
              You
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 mt-1 min-h-6">
          {captured.length > 0 && (
            <span className="text-gray-500 dark:text-gray-400 text-lg leading-none">
              {captured.map((piece, i) => (
                <span key={i}>{GLYPHS[piece] ?? piece}</span>
              ))}
            </span>
          )}
          {advantage > 0 && (
            <span className="text-sm font-medium text-green-600 dark:text-green-400">+{advantage}</span>
          )}
        </div>
      </div>
      <Clock clock={clock} seat={seat} timeControlMs={timeControlMs} active={active} />
    </div>
  );
}