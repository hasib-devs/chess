// app/lib/time-controls.ts
// Single source of truth for time controls: presets, custom parse/format, and
// which keys are eligible for Quick Play matchmaking. Consumed by the create
// form, POST /api/games, the /play picker, quick-play join, and every display
// site (game page, history, live). Unlimited games use baseMs === 0 and never
// run a clock.

export interface TimeControl {
  key: string;
  label: string;
  baseMs: number;
  incrementMs: number;
}

export const TIME_CONTROLS: readonly TimeControl[] = [
  { key: 'unlimited', label: 'Unlimited', baseMs: 0, incrementMs: 0 },
  { key: '1+0', label: '1 + 0', baseMs: 60_000, incrementMs: 0 },
  { key: '3+0', label: '3 + 0', baseMs: 180_000, incrementMs: 0 },
  { key: '5+0', label: '5 + 0', baseMs: 300_000, incrementMs: 0 },
  { key: '10+0', label: '10 + 0', baseMs: 600_000, incrementMs: 0 },
  { key: '15+10', label: '15 + 10', baseMs: 900_000, incrementMs: 10_000 },
];

/** Preset keys only; `custom` is parsed by parseCustomTimeControl. */
export function parseTimeControl(key: string): { baseMs: number; incrementMs: number } | null {
  const preset = TIME_CONTROLS.find((t) => t.key === key);
  return preset ? { baseMs: preset.baseMs, incrementMs: preset.incrementMs } : null;
}

/** 1–60 minutes, 0–60 seconds, integers only. */
export function parseCustomTimeControl(
  baseMinutes: number,
  incrementSeconds: number,
): { baseMs: number; incrementMs: number } | null {
  if (!Number.isInteger(baseMinutes) || baseMinutes < 1 || baseMinutes > 60) return null;
  if (!Number.isInteger(incrementSeconds) || incrementSeconds < 0 || incrementSeconds > 60) return null;
  return { baseMs: baseMinutes * 60_000, incrementMs: incrementSeconds * 1000 };
}

export function formatTimeControl(baseMs: number, incrementMs = 0): string {
  if (baseMs === 0) return 'Unlimited';
  return `${Math.round(baseMs / 60_000)}+${Math.round(incrementMs / 1000)}`;
}

/** Display name of the speed class (challenge lobby); unlimited is casual. */
export function speedName(baseMs: number): string {
  if (baseMs === 0) return 'Casual';
  const minutes = baseMs / 60_000;
  if (minutes < 3) return 'Bullet';
  if (minutes < 10) return 'Blitz';
  if (minutes < 30) return 'Rapid';
  return 'Classical';
}

/** Unlimited is casual — it never enters a Quick Play pool. */
export function isQuickPlayEligible(key: string): boolean {
  const parsed = parseTimeControl(key);
  return parsed !== null && parsed.baseMs > 0;
}