// app/lib/promotion.ts
// Promotion detection for the board's picker: a pawn reaching the last rank
// must open Q/R/B/N instead of silently defaulting to a queen.
import { Chess } from "chess.js";

export function promotionNeeded(fen: string, from: string, to: string): boolean {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return false;
  }
  const piece = chess.get(from as never);
  if (!piece || piece.type !== "p") return false;
  const lastRank = piece.color === "w" ? 8 : 1;
  return Number(to[1]) === lastRank;
}