// app/components/GameStatus.tsx
import type { GameState } from '../lib/protocol';

interface GameStatusProps {
  gameState: GameState;
  yourColor: 'w' | 'b' | null;
}

export function GameStatus({ gameState, yourColor }: GameStatusProps) {
  if (gameState.status === 'waiting') {
    return <div className="text-center text-gray-600 dark:text-gray-400 py-4">Waiting for opponent...</div>;
  }

  if (gameState.status === 'finished') {
    const result = gameState.result;
    let message = '';
    if (result === 'white') message = yourColor === 'w' ? 'You won!' : 'You lost.';
    else if (result === 'black') message = yourColor === 'b' ? 'You won!' : 'You lost.';
    else message = 'Draw.';
    return (
      <div className="text-center py-4">
        <div className="text-2xl font-bold text-green-600 dark:text-green-400 mb-2">{message}</div>
        <div className="text-gray-600 dark:text-gray-400">Game over</div>
      </div>
    );
  }

  const isYourTurn = gameState.turn === yourColor;

  return (
    <div className="text-center py-2">
      <div className={`font-medium ${isYourTurn ? 'text-blue-600 dark:text-blue-400' : 'text-gray-600 dark:text-gray-400'}`}>
        {isYourTurn ? 'Your turn' : "Opponent's turn"}
      </div>
    </div>
  );
}