import { describe, expect, it } from 'vitest';
import {
  buildResultSummary,
  describeResult,
  timeControlText,
} from '../app/lib/share';

describe('result share helpers', () => {
  it('describes the result for the viewer', () => {
    expect(describeResult('white', 'w')).toBe('You won');
    expect(describeResult('white', 'b')).toBe('You lost');
    expect(describeResult('black', 'w')).toBe('You lost');
    expect(describeResult('black', 'b')).toBe('You won');
    expect(describeResult('draw', 'w')).toBe('Draw');
    expect(describeResult('abandoned', 'b')).toBe('Game abandoned');
    expect(describeResult(null, 'w')).toBe('');
  });

  it('formats the time control', () => {
    expect(timeControlText(0, 0)).toBe('Unlimited');
    expect(timeControlText(600000, 0)).toBe('10+0');
    expect(timeControlText(900000, 10000)).toBe('15+10');
  });

  it('builds a copy-paste summary', () => {
    expect(
      buildResultSummary('white', 'w', 12, 600000, 0, 'https://example.com/game/1'),
    ).toBe('You won · 12 moves · 10+0 — https://example.com/game/1');
    expect(
      buildResultSummary('draw', 'b', 40, 0, 0, 'https://example.com/game/2'),
    ).toBe('Draw · 40 moves · Unlimited — https://example.com/game/2');
  });
});