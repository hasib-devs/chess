// app/components/MovePanel.tsx
// Right-rail moves list: the replayed move panel plus the preview indicator.
import { MoveList } from './MoveList';

interface MovePanelProps {
  history: string[];
  positions: string[];
  result?: 'white' | 'black' | 'draw' | 'abandoned';
  timeControlMs: number;
  gameId: string;
  previewFen: string | null;
  onPreviewFen: (fen: string | null) => void;
}

export function MovePanel({
  history,
  positions,
  result,
  timeControlMs,
  gameId,
  previewFen,
  onPreviewFen,
}: MovePanelProps) {
  if (history.length === 0) return null;
  return (
    <div className="space-y-2">
      <MoveList
        history={history}
        positions={positions}
        result={result}
        timeControlMs={timeControlMs}
        gameId={gameId}
        onPreviewFen={(fen) => onPreviewFen(fen)}
      />
      {previewFen && (
        <div className="bg-white dark:bg-gray-800 rounded-lg p-3 text-center text-sm text-gray-600 dark:text-gray-400">
          Viewing move preview —{' '}
          <button
            type="button"
            onClick={() => onPreviewFen(null)}
            className="text-blue-600 dark:text-blue-400 hover:underline"
          >
            Live
          </button>
        </div>
      )}
    </div>
  );
}