import { formatTimeControl } from './time-controls';

export function describeResult(
  result: string | null | undefined,
  yourColor: 'w' | 'b' | null,
): string {
  if (result === 'white') return yourColor === 'w' ? 'You won' : 'You lost';
  if (result === 'black') return yourColor === 'w' ? 'You lost' : 'You won';
  if (result === 'draw') return 'Draw';
  if (result === 'abandoned') return 'Game abandoned';
  return '';
}

export function timeControlText(baseMs: number, incrementMs = 0): string {
  return formatTimeControl(baseMs, incrementMs);
}

export function buildResultSummary(
  result: string | null | undefined,
  yourColor: 'w' | 'b' | null,
  moves: number,
  timeControlMs: number,
  incrementMs: number,
  url: string,
): string {
  return `${describeResult(result, yourColor)} · ${moves} moves · ${timeControlText(timeControlMs, incrementMs)} — ${url}`;
}

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    textarea.remove();
  }
}