// Clock display formatting: m:ss normally, tenths (s.d) under 10 seconds.
// Both digits come from the same value — 9.5s must render "9.5", not "10.5".
import { describe, expect, it } from 'vitest';
import { formatClock } from '../app/lib/clock-format';

describe('formatClock', () => {
  it('renders m:ss above ten seconds', () => {
    expect(formatClock(600000)).toBe('10:00');
    expect(formatClock(59000)).toBe('00:59');
    expect(formatClock(61000)).toBe('01:01');
    expect(formatClock(0)).toBe('00:00');
  });

  it('renders tenths under ten seconds from the same value', () => {
    expect(formatClock(9500)).toBe('9.5');
    expect(formatClock(9000)).toBe('9.0');
    expect(formatClock(9999)).toBe('9.9');
    expect(formatClock(1001)).toBe('1.0');
    expect(formatClock(100)).toBe('0.1');
  });

  it('crosses the boundary cleanly', () => {
    expect(formatClock(10000)).toBe('00:10');
    expect(formatClock(9990)).toBe('9.9');
  });
});