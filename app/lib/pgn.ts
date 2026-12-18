export type GameResult = 'white' | 'black' | 'draw' | 'abandoned' | null | undefined;

const RESULT_TEXT: Record<string, string> = {
  white: '1-0',
  black: '0-1',
  draw: '1/2-1/2',
  abandoned: '*',
};

export function pgnResult(result: GameResult): string {
  return (result && RESULT_TEXT[result]) || '*';
}

export function buildPgn(
  history: string[],
  result: GameResult,
  timeControlMs: number,
  now: Date = new Date(),
): string {
  const resultText = pgnResult(result);
  const date = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(
    now.getDate(),
  ).padStart(2, '0')}`;
  const timeControl = Math.round(timeControlMs / 1000);

  const moves: string[] = [];
  for (let i = 0; i < history.length; i += 2) {
    moves.push(`${i / 2 + 1}. ${history[i]}`);
    if (history[i + 1]) moves.push(history[i + 1]);
  }

  return [
    '[Event "Casual Game"]',
    '[Site "Chess"]',
    `[Date "${date}"]`,
    '[White "*"]',
    '[Black "*"]',
    `[Result "${resultText}"]`,
    `[TimeControl "${timeControl}"]`,
    '',
    `${moves.join(' ') || '*'} ${resultText}`,
  ].join('\n');
}