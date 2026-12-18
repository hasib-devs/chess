// Tests for PGN serialization.
import { describe, expect, it } from 'vitest';
import { buildPgn } from '../app/lib/pgn';

const DATE = new Date(2026, 11, 14, 12, 0, 0);

describe('buildPgn', () => {
  it('serializes a finished game with headers and paired moves', () => {
    const pgn = buildPgn(['e4', 'e5', 'Nf3', 'Nc6'], 'black', 600000, DATE);
    expect(pgn).toContain('[Event "Casual Game"]');
    expect(pgn).toContain('[Date "2026.12.14"]');
    expect(pgn).toContain('[Result "0-1"]');
    expect(pgn).toContain('[TimeControl "600"]');
    expect(pgn).toContain('1. e4 e5 2. Nf3 Nc6 0-1');
  });

  it('uses asterisk result for an ongoing or abandoned game', () => {
    const ongoing = buildPgn(['e4'], null, 600000, DATE);
    expect(ongoing).toContain('[Result "*"]');
    expect(ongoing).toContain('1. e4 *');

    const abandoned = buildPgn(['e4', 'e5'], 'abandoned', 600000, DATE);
    expect(abandoned).toContain('[Result "*"]');
    expect(abandoned).toContain('1. e4 e5 *');
  });

  it('serializes a draw', () => {
    const pgn = buildPgn(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'], 'draw', 15 * 60000, DATE);
    expect(pgn).toContain('[Result "1/2-1/2"]');
    expect(pgn).toContain('[TimeControl "900"]');
    expect(pgn).toContain('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1/2-1/2');
  });
});