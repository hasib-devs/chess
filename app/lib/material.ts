// app/lib/material.ts
// Captured pieces and material advantage derived from a FEN. `captured.w` are
// the pieces White has captured (Black's missing pieces) and vice versa;
// `advantage` is White's material minus Black's, in pawns (positive = White up).

const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START_COUNTS: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const CAPTURE_ORDER = ['q', 'r', 'b', 'n', 'p']; // strongest first, lichess-style

export interface MaterialState {
  captured: { w: string[]; b: string[] };
  advantage: number;
}

function countPieces(fen: string): { w: Record<string, number>; b: Record<string, number> } {
  const counts = {
    w: {} as Record<string, number>,
    b: {} as Record<string, number>,
  };
  const board = fen.split(' ')[0];
  for (const char of board) {
    if (char === '/' || /\d/.test(char)) continue;
    const side = char === char.toUpperCase() ? 'w' : 'b';
    const piece = char.toLowerCase();
    counts[side][piece] = (counts[side][piece] ?? 0) + 1;
  }
  return counts;
}

export function materialFromFen(fen: string): MaterialState {
  const counts = countPieces(fen);
  const captured: { w: string[]; b: string[] } = { w: [], b: [] };
  let whiteMaterial = 0;
  let blackMaterial = 0;

  for (const piece of CAPTURE_ORDER) {
    const missingWhite = Math.max(0, (START_COUNTS[piece] ?? 0) - (counts.w[piece] ?? 0));
    const missingBlack = Math.max(0, (START_COUNTS[piece] ?? 0) - (counts.b[piece] ?? 0));
    // missingWhite = White's pieces that are gone = captured BY Black
    for (let i = 0; i < missingWhite; i++) captured.b.push(piece.toUpperCase());
    for (let i = 0; i < missingBlack; i++) captured.w.push(piece.toUpperCase());
    whiteMaterial += (counts.w[piece] ?? 0) * (PIECE_VALUES[piece] ?? 0);
    blackMaterial += (counts.b[piece] ?? 0) * (PIECE_VALUES[piece] ?? 0);
  }

  return { captured, advantage: whiteMaterial - blackMaterial };
}