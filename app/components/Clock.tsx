// app/components/Clock.tsx
// One seat's clock, rendered on that player's card. Unlimited games
// (timeControlMs === 0) show the label instead of a timer.
import { useEffect, useState } from 'react';
import type { ClockState } from '../lib/protocol';
import { formatClock } from '../lib/clock-format';

interface ClockProps {
  clock: ClockState;
  seat: 'w' | 'b';
  timeControlMs: number;
  /** True while this seat's clock is the one running. */
  active: boolean;
}

export function Clock({ clock, seat, timeControlMs, active }: ClockProps) {
  const [display, setDisplay] = useState(seat === 'w' ? clock.whiteMs : clock.blackMs);

  useEffect(() => {
    const now = Date.now();
    const elapsed = clock.activeColor ? now - clock.lastUpdate : 0;
    let value = seat === 'w' ? clock.whiteMs : clock.blackMs;
    if (clock.activeColor === 'w' && seat === 'w') value = Math.max(0, value - elapsed);
    else if (clock.activeColor === 'b' && seat === 'b') value = Math.max(0, value - elapsed);
    setDisplay(value);
  }, [clock, seat]);

  if (timeControlMs === 0) {
    return (
      <div className="text-sm font-medium text-gray-500 dark:text-gray-400" data-testid={`clock-${seat}`}>
        Unlimited
      </div>
    );
  }

  const time = formatClock(display);
  const low = display <= 30000 && display > 0;
  const critical = display <= 10000 && display > 0;

  const color = critical
    ? 'text-red-500 animate-pulse'
    : low
      ? 'text-orange-500'
      : active
        ? 'text-gray-900 dark:text-white'
        : 'text-gray-500 dark:text-gray-400';

  return (
    <div className={`text-2xl font-mono font-bold tabular-nums ${color}`} data-testid={`clock-${seat}`}>
      {time}
    </div>
  );
}