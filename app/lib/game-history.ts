// History feed for a signed-in user: games where they were white or black,
// with the opponent's name, result, and a move count from the moves table.

export type HistoryResult = 'white' | 'black' | 'draw' | 'abandoned' | null;

export interface HistoryGame {
  id: string;
  yourColor: 'w' | 'b';
  opponentName: string;
  result: HistoryResult;
  endedAt: number | null;
  createdAt: number;
  timeControlMs: number;
  incrementMs: number;
  moves: number;
  status: string;
}

interface HistoryRow {
  id: string;
  white_user_id: number | null;
  black_user_id: number | null;
  result: HistoryResult;
  ended_at: number | null;
  created_at: number;
  time_control_ms: number;
  increment_ms: number | null;
  status: string;
  white_name: string | null;
  black_name: string | null;
  move_count: number;
}

const HISTORY_SQL = `
  SELECT g.id, g.white_user_id, g.black_user_id, g.result, g.ended_at, g.created_at,
         g.time_control_ms, g.increment_ms, g.status,
         ww.name AS white_name, bw.name AS black_name,
         (SELECT COUNT(*) FROM moves m WHERE m.game_id = g.id) AS move_count
  FROM games g
  LEFT JOIN users ww ON ww.id = g.white_user_id
  LEFT JOIN users bw ON bw.id = g.black_user_id
  WHERE g.white_user_id = ? OR g.black_user_id = ?
  ORDER BY g.created_at DESC
  LIMIT ? OFFSET ?
`;

function mapHistoryRow(row: HistoryRow, userId: number): HistoryGame {
  const yourColor = row.white_user_id === userId ? 'w' : 'b';
  const opponentName = (yourColor === 'w' ? row.black_name : row.white_name) || 'Opponent';
  return {
    id: row.id,
    yourColor,
    opponentName,
    result: row.result,
    endedAt: row.ended_at,
    createdAt: row.created_at,
    timeControlMs: row.time_control_ms,
    incrementMs: row.increment_ms ?? 0,
    moves: Number(row.move_count),
    status: row.status,
  };
}

export async function getHistoryPage(
  db: Env['DB'],
  userId: number,
  limit = 20,
  offset = 0,
): Promise<{ games: HistoryGame[]; hasMore: boolean }> {
  const result = await db.prepare(HISTORY_SQL).bind(userId, userId, limit + 1, offset).all<HistoryRow>();
  const rows = result.results.slice(0, limit);
  return { games: rows.map((row) => mapHistoryRow(row, userId)), hasMore: result.results.length > limit };
}

export async function getHistory(db: Env['DB'], userId: number, limit = 50): Promise<HistoryGame[]> {
  return (await getHistoryPage(db, userId, limit, 0)).games;
}

export type HistoryFilter = 'all' | 'wins' | 'losses' | 'draws';

export function filterHistory(games: HistoryGame[], filter: HistoryFilter): HistoryGame[] {
  if (filter === 'all') return games;
  return games.filter((game) => {
    if (filter === 'draws') return game.result === 'draw';
    const won =
      (game.result === 'white' && game.yourColor === 'w') ||
      (game.result === 'black' && game.yourColor === 'b');
    if (filter === 'wins') return won;
    return !won && (game.result === 'white' || game.result === 'black');
  });
}

export interface GameStats {
  total: number;
  wins: number;
  losses: number;
  draws: number;
  abandoned: number;
  winRate: number | null;
  poolStats: Record<string, number>;
}

interface StatsRow {
  total: number;
  wins: number | null;
  losses: number | null;
  draws: number | null;
  abandoned: number | null;
}

const STATS_SQL = `
  SELECT
    COUNT(*) AS total,
    SUM(CASE WHEN (g.white_user_id = ? AND g.result = 'white') OR (g.black_user_id = ? AND g.result = 'black') THEN 1 ELSE 0 END) AS wins,
    SUM(CASE WHEN (g.white_user_id = ? AND g.result = 'black') OR (g.black_user_id = ? AND g.result = 'white') THEN 1 ELSE 0 END) AS losses,
    SUM(CASE WHEN g.result = 'draw' THEN 1 ELSE 0 END) AS draws,
    SUM(CASE WHEN g.result = 'abandoned' THEN 1 ELSE 0 END) AS abandoned
  FROM games g
  WHERE g.white_user_id = ? OR g.black_user_id = ?
`;

export async function getGameStats(db: Env['DB'], userId: number): Promise<GameStats> {
  const row = await db.prepare(STATS_SQL)
    .bind(userId, userId, userId, userId, userId, userId)
    .first<StatsRow>();

  const total = Number(row?.total) || 0;
  const wins = Number(row?.wins) || 0;
  const losses = Number(row?.losses) || 0;
  const draws = Number(row?.draws) || 0;
  const abandoned = Number(row?.abandoned) || 0;
  const decided = wins + losses + draws;

  // Per-pool rating stats from user_ratings table
  const poolKeyOrder = ['1+0', '3+0', '5+0', '10+0', '15+10'];
  const poolStats: Record<string, number> = {};
  for (const key of poolKeyOrder) {
    const pr = await db.prepare(
      `SELECT rating FROM user_ratings WHERE user_id = ? AND pool_key = ?`,
    )
      .bind(userId, key)
      .first<{ rating: number }>();
    poolStats[key] = pr?.rating ?? 0;
  }

  return {
    total,
    wins,
    losses,
    draws,
    abandoned,
    winRate: decided ? Math.round((wins / decided) * 100) : null,
    poolStats,
  };
}

export interface LiveGame {
  id: string;
  yourColor: 'w' | 'b';
  opponentName: string;
  status: 'waiting' | 'active';
  moves: number;
  timeControlMs: number;
  incrementMs: number;
  createdAt: number;
  connected?: number | null;
}

interface LiveRow {
  id: string;
  white_user_id: number | null;
  black_user_id: number | null;
  status: string;
  created_at: number;
  time_control_ms: number;
  increment_ms: number | null;
  white_name: string | null;
  black_name: string | null;
  move_count: number;
}

const LIVE_SQL = `
  SELECT g.id, g.white_user_id, g.black_user_id, g.status, g.created_at,
         g.time_control_ms, g.increment_ms,
         ww.name AS white_name, bw.name AS black_name,
         (SELECT COUNT(*) FROM moves m WHERE m.game_id = g.id) AS move_count
  FROM games g
  LEFT JOIN users ww ON ww.id = g.white_user_id
  LEFT JOIN users bw ON bw.id = g.black_user_id
  WHERE (g.white_user_id = ? OR g.black_user_id = ?)
    AND g.status IN ('waiting', 'active')
  ORDER BY g.created_at DESC
  LIMIT ? OFFSET ?
`;

export async function getLiveGamesPage(
  db: Env['DB'],
  userId: number,
  limit = 20,
  offset = 0,
): Promise<{ games: LiveGame[]; hasMore: boolean }> {
  const result = await db.prepare(LIVE_SQL).bind(userId, userId, limit + 1, offset).all<LiveRow>();
  const rows = result.results.slice(0, limit);
  return { games: rows.map((row) => mapLiveRow(row, userId)), hasMore: result.results.length > limit };
}

function mapLiveRow(row: LiveRow, userId: number): LiveGame {
  const yourColor = row.white_user_id === userId ? 'w' : 'b';
  return {
    id: row.id,
    yourColor,
    opponentName: (yourColor === 'w' ? row.black_name : row.white_name) || 'Opponent',
    status: row.status as 'waiting' | 'active',
    moves: Number(row.move_count),
    timeControlMs: row.time_control_ms,
    incrementMs: row.increment_ms ?? 0,
    createdAt: row.created_at,
    connected: null,
  };
}

export async function getLiveGames(db: Env['DB'], userId: number, limit = 20): Promise<LiveGame[]> {
  return (await getLiveGamesPage(db, userId, limit, 0)).games;
}

export async function enrichLiveGames<T extends LiveGame>(
  games: T[],
  getConnected: (gameId: string) => Promise<number | null>,
): Promise<(T & { connected: number | null })[]> {
  return Promise.all(
    games.map(async (game) => ({ ...game, connected: await getConnected(game.id) })),
  );
}

export function doId(name: string): any {
  const Ctor = (globalThis as any).DurableObjectId;
  return Ctor ? Ctor.fromString(name) : name;
}

export type HistoryDateRange = 'all' | '7d' | '30d' | 'year';

export function filterHistorySearch(
  games: HistoryGame[],
  search: string,
  date: HistoryDateRange,
): HistoryGame[] {
  const term = search.trim().toLowerCase();
  const days = date === '7d' ? 7 : date === '30d' ? 30 : date === 'year' ? 365 : 0;
  const now = Date.now();
  return games.filter((game) => {
    if (term && !game.opponentName.toLowerCase().includes(term)) return false;
    if (!days) return true;
    const timestamp = game.endedAt ?? game.createdAt;
    return now - timestamp <= days * 86400000;
  });
}