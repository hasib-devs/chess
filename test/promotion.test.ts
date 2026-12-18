// Promotion detection for the board's picker: a pawn reaching the last rank
// must open Q/R/B/N instead of silently defaulting to a queen.
import { describe, expect, it } from 'vitest';
import { promotionNeeded } from '../app/lib/promotion';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// white pawn on e7, black to move
const E7 = 'rnbqkbnr/ppppPppp/8/8/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 3';
// white pawn on a2 (unmoved), start position again
const A2 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('promotionNeeded', () => {
  it('detects a pawn reaching the last rank', () => {
    expect(promotionNeeded(E7, 'e7', 'e8')).toBe(true);
    expect(promotionNeeded(E7, 'e7', 'd8')).toBe(true); // capture-promotion
    // a black pawn on e2 promotes on e1 (rank 1 for black)
    const blackOnE2 = 'rnbqkbnr/pppppppp/8/8/8/8/4p3/RNBQKBNR w KQkq - 0 1';
    expect(promotionNeeded(blackOnE2, 'e2', 'e1')).toBe(true);
  });

  it('is false for ordinary pawn pushes', () => {
    expect(promotionNeeded(START, 'e2', 'e4')).toBe(false);
    expect(promotionNeeded(A2, 'a2', 'a4')).toBe(false);
  });

  it('is false for non-pawn pieces', () => {
    // knight g1 -> f3 from the start position
    expect(promotionNeeded(START, 'g1', 'f3')).toBe(false);
    // a rook that happens to move to the last rank from the back rank
    expect(promotionNeeded(START, 'a1', 'a2')).toBe(false);
  });

  it('is false when the destination is not the last rank for the mover', () => {
    // white pawn pushing to the 5th rank is not a promotion
    const pawnOnA4 = 'rnbqkbnr/pppppppp/8/8/P7/8/1PPPPPPP/RNBQKBNR b KQkq - 0 1';
    expect(promotionNeeded(pawnOnA4, 'a4', 'a5')).toBe(false);
  });

  it('is false for an impossible move', () => {
    expect(promotionNeeded(START, 'e2', 'e5')).toBe(false); // not a legal pawn push
    expect(promotionNeeded(START, 'a1', 'h8')).toBe(false); // not a rook slide
  });
});