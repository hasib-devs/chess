import { describe, it, expect } from 'vitest';
import type { GameOverPayload } from '../app/lib/protocol';

describe('GameOverPayload', () => {
  it('insufficient_material is a valid reason', () => {
    const p: GameOverPayload = {
      result: 'draw',
      reason: 'insufficient_material',
      finalFen: 'k7/8/8/8/8/8/8/K7 w - - 0 1',
      finalPgn: '',
    };
    expect(p.reason).toBe('insufficient_material');
  });
});
