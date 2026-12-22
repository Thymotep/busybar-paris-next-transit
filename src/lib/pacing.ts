/** Active hours, quota pacing, backoff and data freshness. Pure, all in seconds. */

export const DAY = 86400;

/** "HH:MM" or "HH:MM:SS" to seconds after midnight, or null. */
export function parseClock(value: unknown): number | null {
  const m = typeof value === "string" ? /^(\d\d):(\d\d)(?::(\d\d))?$/.exec(value) : null;
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) : null;
}

/** Equal bounds mean always active. A window may cross midnight. */
export function isActive(clock: number, start: number, end: number): boolean {
  if (start === end) return true;
  return start < end ? clock >= start && clock < end : clock >= start || clock < end;
}

/** Active seconds within the next `span` seconds, to within 10 minutes. */
export function activeSeconds(clock: number, span: number, start: number, end: number): number {
  const step = 600;
  let total = 0;
  for (let s = 0; s < span; s += step) {
    if (isActive((clock + s) % DAY, start, end)) total += Math.min(step, span - s);
  }
  return total;
}

/** Share of the budget spent at full speed before the rest is spread out. */
const FULL_SPEED = 0.6;

/**
 * Seconds between two refreshes of the same line, or null once the budget is spent.
 * Full speed first; from 60% of the budget on, the rest is spread over the remaining active time.
 */
export function refreshInterval(p: {
  configured: number;
  used: number;
  budget: number;
  requestsPerCycle: number;
  activeLeft: number;
}): number | null {
  const left = p.budget - p.used;
  if (left <= 0) return null;
  if (p.used < p.budget * FULL_SPEED) return p.configured;
  return Math.max(p.configured, Math.ceil((p.activeLeft * p.requestsPerCycle) / left));
}

const BACKOFF = [15, 30, 60, 120, 300];

/** Wait after the nth failure in a row, n starting at 1. */
export function backoff(failures: number): number {
  return BACKOFF[Math.min(Math.max(failures, 1), BACKOFF.length) - 1];
}

/** How long data survives when refreshes fail. */
export const MAX_STALE = 180;

/** How the age of the data has to be shown. */
export function freshness(age: number, failing: boolean, interval: number): "live" | "stale" | "expired" {
  if (failing) return age > MAX_STALE ? "expired" : "stale";
  if (age > 15 * 60) return "expired";
  return age > Math.min(MAX_STALE, interval + 45) ? "stale" : "live";
}
