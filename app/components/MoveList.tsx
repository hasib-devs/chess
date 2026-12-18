import { useState } from 'react';
import { buildPgn, type GameResult } from '../lib/pgn';

interface MoveListProps {
  history: string[];
  positions: string[];
  result?: GameResult;
  timeControlMs: number;
  gameId: string;
  onPreviewFen: (fen: string) => void;
}

export function MoveList({ history, positions, result, timeControlMs, gameId, onPreviewFen }: MoveListProps) {
  const [copied, setCopied] = useState(false);

  if (history.length === 0) return null;

  const copyPgn = async () => {
    const pgn = buildPgn(history, result, timeControlMs);
    try {
      await navigator.clipboard.writeText(pgn);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = pgn;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const buttonClass = 'text-xs text-blue-600 dark:text-blue-400 hover:underline';

  const downloadPgn = () => {
    const pgn = buildPgn(history, result, timeControlMs);
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `game-${gameId}.pgn`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const moveButton = (san: string, index: number) => {
    const fen = positions[index];
    if (!fen) return <span>{san}</span>;
    return (
      <button
        type="button"
        onClick={() => onPreviewFen(fen)}
        className="text-left hover:underline"
        aria-label={`Preview move ${index + 1}: ${san}`}
      >
        {san}
      </button>
    );
  };

  const pairs: { no: number; white?: { san: string; index: number }; black?: { san: string; index: number } }[] = [];
  for (let i = 0; i < history.length; i += 2) {
    pairs.push({
      no: i / 2 + 1,
      white: { san: history[i], index: i },
      black: history[i + 1] ? { san: history[i + 1], index: i + 1 } : undefined,
    });
  }

  return (
    <section className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-4">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Moves</h2>
        <div className="flex items-center gap-3">
          <button type="button" onClick={copyPgn} className={buttonClass}>
            {copied ? 'Copied!' : 'Copy PGN'}
          </button>
          <button type="button" onClick={downloadPgn} className={buttonClass}>
            Download PGN
          </button>
        </div>
      </div>
      <div className="max-h-56 overflow-y-auto font-mono text-sm text-gray-800 dark:text-gray-200">
        {pairs.map((row) => (
          <div key={row.no} className="grid grid-cols-[2.5rem_1fr_1fr] gap-2 leading-6">
            <span className="text-gray-500 dark:text-gray-400">{row.no}.</span>
            {row.white ? moveButton(row.white.san, row.white.index) : <span />}
            {row.black ? moveButton(row.black.san, row.black.index) : <span />}
          </div>
        ))}
      </div>
    </section>
  );
}