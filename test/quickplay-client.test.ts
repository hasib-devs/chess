// test/quickplay-client.test.ts
// Outcome classification for the /play client: every non-matched outcome must
// end the search (message), only 'queued'/'waiting' continue. Pure functions in
// app/lib/quickplay.ts — the component wires these to effects.
import { describe, it, expect } from 'vitest';
import { classifyJoin, classifyStatus } from '../app/lib/quickplay';

const MATCHED = { status: 'matched', gameId: 'g1', yourPlayerId: 'p1', yourColor: 'w' };

describe('classifyJoin', () => {
  it('continues searching when the join is queued', () => {
    expect(classifyJoin(200, { status: 'queued' })).toEqual({ kind: 'searching' });
  });

  it('goes straight to the game when the join returns an existing match', () => {
    expect(classifyJoin(200, MATCHED)).toEqual({ kind: 'matched', gameId: 'g1', yourPlayerId: 'p1' });
  });

  it('stops with a message when the queue says none', () => {
    expect(classifyJoin(200, { status: 'none' }).kind).toBe('stop');
  });

  it('stops on 401 (session expired)', () => {
    expect(classifyJoin(401, null)).toEqual({ kind: 'stop', message: expect.stringContaining('session') });
  });

  it('stops on server error instead of hanging', () => {
    expect(classifyJoin(500, null).kind).toBe('stop');
  });

  it('stops on a malformed body', () => {
    expect(classifyJoin(200, null).kind).toBe('stop');
  });
});

describe('classifyStatus', () => {
  it('keeps polling while waiting', () => {
    expect(classifyStatus(200, { status: 'waiting' })).toEqual({ kind: 'retry', waitTimeMs: 0 });
  });

  it('keeps polling while waiting with elapsed time', () => {
    expect(classifyStatus(200, { status: 'waiting', waitTimeMs: 5000 })).toEqual({ kind: 'retry', waitTimeMs: 5000 });
  });

  it('goes to the game on matched', () => {
    expect(classifyStatus(200, MATCHED)).toEqual({ kind: 'matched', gameId: 'g1', yourPlayerId: 'p1' });
  });

  it('stops with a message when the search is gone', () => {
    expect(classifyStatus(200, { status: 'none' }).kind).toBe('stop');
  });

  it('stops on 401 (session expired)', () => {
    expect(classifyStatus(401, null).kind).toBe('stop');
  });

  it('stops on server error instead of polling forever', () => {
    expect(classifyStatus(502, null).kind).toBe('stop');
  });
});