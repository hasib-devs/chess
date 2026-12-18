// app/lib/protocol.ts
export type ClientMessage =
  | { type: 'join'; playerId: string; userId?: number }
  | { type: 'move'; from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }
  | { type: 'resign' }
  | { type: 'draw_offer' }
  | { type: 'draw_accept' }
  | { type: 'draw_decline' }
  | { type: 'draw_cancel' }
  | { type: 'rematch' }
  | { type: 'ping' };

export type ServerMessage =
  | { type: 'state'; payload: GameState }
  | { type: 'move'; payload: MoveBroadcast }
  | { type: 'clock'; payload: ClockState }
  | { type: 'game_over'; payload: GameOverPayload }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong' }
  | { type: 'rematch_ready'; gameId: string }
  | { type: 'draw_offer'; from: 'w' | 'b' }
  | { type: 'draw_accept' }
  | { type: 'draw_decline'; from: 'w' | 'b' }
  | { type: 'draw_cancel'; from: 'w' | 'b' };

export interface GameState {
  gameId: string;
  fen: string;
  pgn: string;
  history: string[];
  positions: string[];
  turn: 'w' | 'b';
  timeControlMs: number;
  clock: ClockState;
  status: 'waiting' | 'active' | 'finished';
  // Each socket gets only its own seat handle (so an anonymously-seated
  // player can re-seat on reconnect); no other handle ever leaves the DO.
  yourHandle?: string;
  // Sticky seat occupancy, derived from the DO's seat claims: the creator's
  // seat is reserved at creation (one side true from the start), and the
  // invitee's join flips the second. The only "both players are in" signal —
  // `status` says "active" as soon as both seat handles exist, before anyone
  // ever connects.
  seats: { w: boolean; b: boolean };
  whiteUserId: number | null;
  blackUserId: number | null;
  yourColor: 'w' | 'b' | null;
  result?: 'white' | 'black' | 'draw' | 'abandoned';
}

/** The four draw-flow server messages, one source of truth for the hook. */
export type DrawMessage =
  | { type: 'draw_offer'; from: 'w' | 'b' }
  | { type: 'draw_accept' }
  | { type: 'draw_decline'; from: 'w' | 'b' }
  | { type: 'draw_cancel'; from: 'w' | 'b' };

export interface ClockState {
  whiteMs: number;
  blackMs: number;
  activeColor: 'w' | 'b' | null;
  lastUpdate: number;
}

export interface MoveBroadcast {
  san: string;
  uci: string;
  fen: string;
  fenBefore: string;
  history: string[];
  positions: string[];
  turn: 'w' | 'b';
  clock: ClockState;
  moveNumber: number;
}

export interface GameOverPayload {
  result: 'white' | 'black' | 'draw' | 'abandoned';
  reason: 'checkmate' | 'stalemate' | 'timeout' | 'resignation' | 'agreement' | 'threefold' | 'fifty_move' | 'insufficient_material' | 'cancellation';
  finalFen: string;
  finalPgn: string;
  whiteRatingBefore?: number;
  blackRatingBefore?: number;
  whiteRatingAfter?: number;
  blackRatingAfter?: number;
  whiteRatingDelta?: number;
  blackRatingDelta?: number;
}

export interface MovePayload {
  from: string;
  to: string;
  promotion?: 'q' | 'r' | 'b' | 'n';
}