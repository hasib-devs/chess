// Captured pieces and material advantage derived from a FEN — the numbers on
// each player card. FENs come from chess.js so they're never hand-written.
import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { materialFromFen } from '../app/lib/material';

const START_FEN = new Chess().fen();

function afterMoves(...sans: string[]): string {
  const chess = new Chess();
  for (const san of sans) chess.move(san);
  return chess.fen();
}

describe('materialFromFen', () => {
  it('reports no captures and no advantage at the start', () => {
    const result = materialFromFen(START_FEN);
    expect(result.captured).toEqual({ w: [], b: [] });
    expect(result.advantage).toBe(0);
  });

  it('credits White with the pawn captured on exd5', () => {
    const fen = afterMoves('e4', 'd5', 'exd5');
    const result = materialFromFen(fen);
    expect(result.captured.w).toEqual(['P']);
    expect(result.captured.b).toEqual([]);
    expect(result.advantage).toBe(1);
  });

  it('credits Black when White loses a queen', () => {
    const chess = new Chess();
    chess.move('e4');
    chess.move('e5');
    chess.remove('d1'); // white's queen is off the board
    const result = materialFromFen(chess.fen());
    expect(result.captured.b).toEqual(['Q']);
    expect(result.advantage).toBe(-9);
  });

  it('counts a promoted queen (a promotion masks one captured queen)', () => {
    // bare kings plus a white pawn on g7 that promotes on the empty g8.
    const chess = new Chess('4k3/6P1/8/8/8/8/8/4K3 w - - 0 1');
    chess.move('g8=Q');
    const result = materialFromFen(chess.fen());
    // black lost every non-king piece (captured BY white), strongest first
    expect(result.captured.w).toEqual(['Q', 'R', 'R', 'B', 'B', 'N', 'N', 'P', 'P', 'P', 'P', 'P', 'P', 'P', 'P']);
    // white lost every piece except the king and the promoted queen — the
    // original queen is masked by the promoted one on the board
    expect(result.captured.b).toEqual(['R', 'R', 'B', 'B', 'N', 'N', 'P', 'P', 'P', 'P', 'P', 'P', 'P', 'P']);
    expect(result.advantage).toBe(9); // one queen against nothing
  });

  it('ignores the move counters and castling fields', () => {
    const result = materialFromFen(`${START_FEN.split(' ')[0]} b KQkq - 4 7`);
    expect(result.advantage).toBe(0);
  });
});