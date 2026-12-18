import { describe, expect, it } from 'vitest';
import {
  TIME_CONTROLS,
  formatTimeControl,
  isQuickPlayEligible,
  parseCustomTimeControl,
  parseTimeControl,
} from '../app/lib/time-controls';

describe('time controls', () => {
  it('parses preset keys to base + increment', () => {
    expect(parseTimeControl('unlimited')).toEqual({ baseMs: 0, incrementMs: 0 });
    expect(parseTimeControl('1+0')).toEqual({ baseMs: 60000, incrementMs: 0 });
    expect(parseTimeControl('10+0')).toEqual({ baseMs: 600000, incrementMs: 0 });
    expect(parseTimeControl('15+10')).toEqual({ baseMs: 900000, incrementMs: 10000 });
  });

  it('rejects unknown keys', () => {
    expect(parseTimeControl('10min')).toBeNull();
    expect(parseTimeControl('')).toBeNull();
  });

  it('parses custom controls within bounds', () => {
    expect(parseCustomTimeControl(7, 5)).toEqual({ baseMs: 420000, incrementMs: 5000 });
    expect(parseCustomTimeControl(1, 0)).toEqual({ baseMs: 60000, incrementMs: 0 });
    expect(parseCustomTimeControl(60, 60)).toEqual({ baseMs: 3600000, incrementMs: 60000 });
  });

  it('rejects out-of-bounds or fractional custom controls', () => {
    expect(parseCustomTimeControl(0, 0)).toBeNull();
    expect(parseCustomTimeControl(61, 0)).toBeNull();
    expect(parseCustomTimeControl(10, 61)).toBeNull();
    expect(parseCustomTimeControl(2.5, 0)).toBeNull();
  });

  it('formats controls for display', () => {
    expect(formatTimeControl(0, 0)).toBe('Unlimited');
    expect(formatTimeControl(600000, 0)).toBe('10+0');
    expect(formatTimeControl(900000, 10000)).toBe('15+10');
  });

  it('marks only timed presets quick-play eligible', () => {
    expect(isQuickPlayEligible('unlimited')).toBe(false);
    expect(isQuickPlayEligible('10+0')).toBe(true);
    expect(isQuickPlayEligible('10min')).toBe(false);
  });

  it('exposes the preset list once, unlimited first', () => {
    expect(TIME_CONTROLS.map((t) => t.key)).toEqual([
      'unlimited',
      '1+0',
      '3+0',
      '5+0',
      '10+0',
      '15+10',
    ]);
  });
});