// app/components/Board.tsx
import { useEffect, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Config } from 'chessground/config';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { GameState } from '../lib/protocol';
import { promotionNeeded } from '../lib/promotion';

interface BoardProps {
  gameState: GameState;
  onMove: (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => void;
  fen?: string;
  readOnly?: boolean;
}

const PROMOTION_PIECES = ['q', 'r', 'b', 'n'] as const;
const PROMOTION_GLYPHS: Record<(typeof PROMOTION_PIECES)[number], string> = {
  q: '♕',
  r: '♖',
  b: '♗',
  n: '♘',
};

export function Board({ gameState, onMove, fen, readOnly }: BoardProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cgRef = useRef<Api | null>(null);
  const orientationRef = useRef<'white' | 'black'>(gameState.yourColor === 'b' ? 'black' : 'white');
  const [pending, setPending] = useState<{ from: Key; to: Key } | null>(null);
  const position = fen ?? gameState.fen;
  const turnColor: 'white' | 'black' = fen
    ? fen.split(' ')[1] === 'b'
      ? 'black'
      : 'white'
    : gameState.turn === 'w'
    ? 'white'
    : 'black';
  const positionRef = useRef(position);
  const turnColorRef = useRef(turnColor);
  const readOnlyRef = useRef(readOnly);

  useEffect(() => {
    positionRef.current = position;
    turnColorRef.current = turnColor;
    readOnlyRef.current = readOnly;
  }, [position, turnColor, readOnly]);

  useEffect(() => {
    if (!containerRef.current) return;

    const config: Config = {
      fen: position,
      orientation: orientationRef.current,
      turnColor,
      movable: {
        free: false,
        color: turnColor === 'white' ? 'white' : 'black',
        events: {
          after: (orig: Key, dest: Key) => {
            if (readOnlyRef.current) {
              cgRef.current?.set({ fen: positionRef.current, turnColor: turnColorRef.current });
              return;
            }
            // A pawn reaching the last rank waits for the picker — never send
            // promotion: undefined (the silent auto-queen bug).
            if (promotionNeeded(positionRef.current, orig, dest)) {
              setPending({ from: orig, to: dest });
              return;
            }
            onMove(orig, dest);
          },
        },
      },
      premovable: { enabled: true },
      animation: { enabled: true },
    };

    cgRef.current = Chessground(containerRef.current, config);

    return () => {
      cgRef.current?.destroy();
      cgRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (cgRef.current) {
      cgRef.current.set({
        fen: position,
        turnColor,
        // Keep movable.color in sync with the side to move. chessground's
        // set() deep-merges config, so this updates only movable.color and
        // leaves free/events/etc. intact. Without this, movable.color stays
        // frozen at creation and the side to move can never move after turn 1.
        movable: { color: turnColor === 'white' ? 'white' : 'black' },
      });
    }
  }, [position, turnColor]);

  useEffect(() => {
    if (gameState.yourColor && cgRef.current) {
      const newOrientation = gameState.yourColor === 'b' ? 'black' : 'white';
      if (newOrientation !== orientationRef.current) {
        orientationRef.current = newOrientation;
        cgRef.current.set({ orientation: newOrientation });
      }
    }
  }, [gameState.yourColor]);

  const flip = () => {
    orientationRef.current = orientationRef.current === 'white' ? 'black' : 'white';
    cgRef.current?.set({ orientation: orientationRef.current });
  };

  const choose = (piece: (typeof PROMOTION_PIECES)[number]) => {
    if (!pending) return;
    onMove(pending.from, pending.to, piece);
    setPending(null);
  };

  const cancel = () => {
    // Revert the board to the pre-move position (chessground already animated).
    cgRef.current?.set({ fen: positionRef.current, turnColor: turnColorRef.current });
    setPending(null);
  };

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        onClick={flip}
        className="text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
      >
        Flip board
      </button>
      <div className="relative w-full aspect-square max-w-[560px] mx-auto" style={{ touchAction: 'none' }}>
        <div ref={containerRef} data-testid="board" data-fen={position} className="w-full aspect-square" />
        {pending && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40 rounded">
            <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-3 flex gap-2">
              {PROMOTION_PIECES.map((piece) => (
                <button
                  key={piece}
                  type="button"
                  onClick={() => choose(piece)}
                  aria-label={`Promote to ${piece}`}
                  className="text-3xl leading-none w-12 h-12 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-900 dark:text-white"
                >
                  {PROMOTION_GLYPHS[piece]}
                </button>
              ))}
              <button
                type="button"
                onClick={cancel}
                aria-label="Cancel promotion"
                className="text-sm px-2 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
              >
                ✕
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}