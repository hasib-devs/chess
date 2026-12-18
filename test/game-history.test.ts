// Tests for the signed-in history feed mapping.
import { describe, expect, it } from 'vitest';
import { env as cfEnv } from 'cloudflare:workers';
import { signSession } from '../app/lib/auth';
import { filterHistory, filterHistorySearch, getGameStats, getHistory, getHistoryPage, getLiveGames, getLiveGamesPage, type HistoryGame } from '../app/lib/game-history';
import { loader as historyLoader } from '../app/routes/history';
import { loader as historyApiLoader } from '../app/routes/api/games.history';
import { loader as liveLoader } from '../app/routes/live';
import { loader as liveApiLoader } from '../app/routes/api/games.live';

const SECRET = 'dGVzdC1zZWNyZXQtYmFzZTY0LWVuY29kZWQtMzItYnl0ZXMtbG9uZyE=';

function useEnv(db: unknown) {
  for (const key of Object.keys(cfEnv)) delete cfEnv[key];
  Object.assign(cfEnv, { AUTH_SECRET: SECRET, DB: db });
}

type HistoryDb = Parameters<typeof getHistory>[0];

function mockDb(rows: unknown[]): HistoryDb {
  return {
    prepare: () => ({
      bind: (..._binds: unknown[]) => ({
        all: async () => ({ results: rows }),
      }),
    }),
  } as unknown as HistoryDb;
}

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'g1',
  white_user_id: 1,
  black_user_id: 2,
  result: 'black',
  ended_at: 1700000000000,
  created_at: 1700000000000,
  time_control_ms: 600000,
  status: 'finished',
  white_name: 'Alice',
  black_name: 'Bob',
  move_count: 12,
  ...overrides,
});

describe('getHistory', () => {
  it('maps white perspective with the black opponent and move count', async () => {
    const games = await getHistory(mockDb([row()]), 1);
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({
      id: 'g1',
      yourColor: 'w',
      opponentName: 'Bob',
      result: 'black',
      moves: 12,
      timeControlMs: 600000,
      endedAt: 1700000000000,
    });
  });

  it('maps black perspective with the white opponent', async () => {
    const games = await getHistory(mockDb([row()]), 2);
    expect(games[0]).toMatchObject({ yourColor: 'b', opponentName: 'Alice' });
  });

  it('returns an empty list when the user has no games', async () => {
    await expect(getHistory(mockDb([]), 99)).resolves.toEqual([]);
  });

  it('falls back to Opponent when the opponent has no user row', async () => {
    const games = await getHistory(mockDb([row({ black_name: null })]), 1);
    expect(games[0].opponentName).toBe('Opponent');
  });

  it('history loader returns mapped games for a signed-in user', async () => {
    const token = await signSession({ sub: '1', email: 'a@b.c', name: 'Ann', avatar: '' }, SECRET);
    useEnv(mockDb([row()]));

    const data = (await historyLoader({
      request: new Request('http://localhost/history', { headers: { Cookie: `session=${token}` } }),
      params: {},
      context: {},
    } as any)) as { games: { opponentName: string; yourColor: string; moves: number }[] };

    expect(data.games).toHaveLength(1);
    expect(data.games[0]).toMatchObject({ opponentName: 'Bob', yourColor: 'w', moves: 12 });
  });

  it('history loader redirects guests to sign-in', async () => {
    useEnv(mockDb([]));
    await expect(
      historyLoader({ request: new Request('http://localhost/history'), params: {}, context: {} } as any),
    ).rejects.toMatchObject({ status: 302 });
  });
});

describe('filterHistory', () => {
  const game = (overrides: Partial<HistoryGame>): HistoryGame => ({
    id: 'g',
    yourColor: 'w',
    opponentName: 'X',
    result: null,
    endedAt: null,
    createdAt: 0,
    timeControlMs: 600000,
    moves: 0,
    status: 'finished',
    ...overrides,
  });

  it('separates wins, losses, draws, and all', () => {
    const games = [
      game({ id: 'w1', yourColor: 'w', result: 'white' }),
      game({ id: 'w2', yourColor: 'b', result: 'black' }),
      game({ id: 'l1', yourColor: 'w', result: 'black' }),
      game({ id: 'd1', yourColor: 'b', result: 'draw' }),
      game({ id: 'a1', yourColor: 'w', result: 'abandoned' }),
    ];
    expect(filterHistory(games, 'wins').map((g) => g.id)).toEqual(['w1', 'w2']);
    expect(filterHistory(games, 'losses').map((g) => g.id)).toEqual(['l1']);
    expect(filterHistory(games, 'draws').map((g) => g.id)).toEqual(['d1']);
    expect(filterHistory(games, 'all')).toHaveLength(5);
  });

  it('filters by opponent search and date range', () => {
    const now = Date.now();
    const games = [
      game({ id: 'a', opponentName: 'Alice', endedAt: now - 1000 }),
      game({ id: 'b', opponentName: 'Bob', endedAt: now - 10 * 86400000 }),
      game({ id: 'c', opponentName: 'Alice', endedAt: now - 40 * 86400000 }),
    ];
    expect(filterHistorySearch(games, 'ali', 'all').map((g) => g.id)).toEqual(['a', 'c']);
    expect(filterHistorySearch(games, '', '7d').map((g) => g.id)).toEqual(['a']);
    expect(filterHistorySearch(games, '', '30d').map((g) => g.id)).toEqual(['a', 'b']);
    expect(filterHistorySearch(games, '', 'year').map((g) => g.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('getHistoryPage and API', () => {
  it('getHistoryPage limits results and reports hasMore', async () => {
    const binds: unknown[] = [];
    const db = {
      prepare: () => ({
        bind: (...values: unknown[]) => {
          binds.push(...values);
          return { all: async () => ({ results: [row(), row(), row()] }) };
        },
      }),
    } as unknown as HistoryDb;

    const page = await getHistoryPage(db, 1, 2, 0);
    expect(page.games).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    expect(binds).toEqual([1, 1, 3, 0]);
  });

  it('history API returns 401 without a session', async () => {
    useEnv(mockDb([]));
    const res = (await historyApiLoader({
      request: new Request('http://localhost/api/games/history'),
      params: {},
      context: {},
    } as any)) as Response;
    expect(res.status).toBe(401);
  });

  it('history API returns a page for a signed-in user', async () => {
    const token = await signSession({ sub: '1', email: 'a@b.c', name: 'Ann', avatar: '' }, SECRET);
    useEnv(mockDb([row()]));

    const res = (await historyApiLoader({
      request: new Request('http://localhost/api/games/history?offset=0&limit=20', {
        headers: { Cookie: `session=${token}` },
      }),
      params: {},
      context: {},
    } as any)) as Response;
    expect(res.status).toBe(200);
    const data = (await res.json()) as { games: unknown[]; hasMore: boolean };
    expect(data.games).toHaveLength(1);
    expect(data.hasMore).toBe(false);
  });
});

describe('getGameStats', () => {
  const mockFirstDb = (row: unknown): HistoryDb =>
    ({
      prepare: () => ({ bind: (..._values: unknown[]) => ({ first: async () => row }) }),
    }) as unknown as HistoryDb;

  it('aggregates results and win rate', async () => {
    const stats = await getGameStats(
      mockFirstDb({ total: 10, wins: 6, losses: 3, draws: 1, abandoned: 0 }),
      1,
    );
    expect(stats).toEqual({ total: 10, wins: 6, losses: 3, draws: 1, abandoned: 0, winRate: 60, poolStats: { '1+0': 0, '3+0': 0, '5+0': 0, '10+0': 0, '15+10': 0 } });
  });

  it('returns zeros and no win rate when there are no games', async () => {
    const stats = await getGameStats(
      mockFirstDb({ total: 0, wins: null, losses: null, draws: null, abandoned: null }),
      1,
    );
    expect(stats).toEqual({ total: 0, wins: 0, losses: 0, draws: 0, abandoned: 0, winRate: null, poolStats: { '1+0': 0, '3+0': 0, '5+0': 0, '10+0': 0, '15+10': 0 } });
  });
});

describe('live games', () => {
  const liveRow = {
    id: 'g1',
    white_user_id: 1,
    black_user_id: 2,
    status: 'active',
    created_at: 0,
    time_control_ms: 600000,
    white_name: 'Ann',
    black_name: 'Bob',
    move_count: 3,
  };

  it('getLiveGames maps the user side and opponent', async () => {
    const games = await getLiveGames(mockDb([liveRow]), 1, 20);
    expect(games).toEqual([
      {
        id: 'g1',
        yourColor: 'w',
        opponentName: 'Bob',
        status: 'active',
        moves: 3,
        timeControlMs: 600000,
        incrementMs: 0,
        createdAt: 0,
        connected: null,
      },
    ]);
  });

  it('live API returns 401 without a session', async () => {
    useEnv(mockDb([]));
    const res = (await liveApiLoader({
      request: new Request('http://localhost/api/games/live'),
      params: {},
      context: {},
    } as any)) as Response;
    expect(res.status).toBe(401);
  });

  it('live page returns games for a signed-in user', async () => {
    const token = await signSession({ sub: '1', email: 'a@b.c', name: 'Ann', avatar: '' }, SECRET);
    useEnv(mockDb([liveRow]));
    const data = (await liveLoader({
      request: new Request('http://localhost/live', { headers: { Cookie: `session=${token}` } }),
      params: {},
      context: {},
    } as any)) as any;
    expect(data.games).toHaveLength(1);
    expect(data.games[0].opponentName).toBe('Bob');
  });

  it('live page redirects guests', async () => {
    useEnv(mockDb([]));
    await expect(
      liveLoader({ request: new Request('http://localhost/live'), params: {}, context: {} } as any),
    ).rejects.toMatchObject({ status: 302 });
  });

  it('getLiveGamesPage limits and reports hasMore', async () => {
    const binds: unknown[] = [];
    const db = {
      prepare: () => ({
        bind: (...values: unknown[]) => {
          binds.push(...values);
          return { all: async () => ({ results: [liveRow, liveRow, liveRow] }) };
        },
      }),
    } as unknown as HistoryDb;

    const page = await getLiveGamesPage(db, 1, 2, 0);
    expect(page.games).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    expect(binds).toEqual([1, 1, 3, 0]);
  });
});