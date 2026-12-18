// Clock display formatting: m:ss normally; under ten seconds, tenths (s.d).
// Both digits derive from the same millisecond value — 9500ms is "9.5", never
// "10.5" (mixing Math.ceil seconds with Math.floor tenths used to do exactly
// that on the final flag stretch).

export function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped > 0 && clamped < 10000) {
    const seconds = Math.floor(clamped / 1000);
    const tenths = Math.floor((clamped % 1000) / 100);
    return `${seconds}.${tenths}`;
  }
  const total = Math.ceil(clamped / 1000);
  const m = Math.floor(total / 60).toString().padStart(2, '0');
  const s = (total % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}