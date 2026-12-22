import type { Departure } from "./departures.ts";
import { readDepartures } from "./siri.ts";

const URL_BASE = "https://prim.iledefrance-mobilites.fr/marketplace/stop-monitoring";
/** Refuse anything larger: the body sits in memory shared with the firmware. RER B sends about 100 KB. */
const MAX_BYTES = 400 * 1024;
const TIMEOUT_MS = 20000;

export type PrimResult =
  | { readonly kind: "ok"; readonly serverTime: number | null; readonly quota: Quota }
  | { readonly kind: "key" | "unknown_stop" | "server" | "network" | "aborted"; readonly quota: Quota }
  | { readonly kind: "limited"; readonly retryAfter: number; readonly quota: Quota };

/** What PRIM reports about today's requests. Absent when it sends no such headers. */
export interface Quota {
  readonly used: number | null;
  readonly resetIn: number | null;
}

const NO_QUOTA: Quota = { used: null, resetIn: null };

function header(res: Response, name: string): number | null {
  const raw = res.headers.get(name);
  const n = raw ? Number(raw) : NaN;
  return isFinite(n) ? n : null;
}

export async function fetchDepartures(
  stop: string,
  line: string,
  key: string,
  signal: AbortController,
  onDeparture: (d: Departure) => void,
  pause: () => Promise<boolean>,
): Promise<PrimResult> {
  const timer = setTimeout(() => signal.abort(), TIMEOUT_MS);
  let quota = NO_QUOTA;
  try {
    const url = `${URL_BASE}?MonitoringRef=${encodeURIComponent(stop)}&LineRef=${encodeURIComponent(line)}`;
    const res = await fetch(url, { headers: { apikey: key }, signal: signal.signal });
    const limit = header(res, "ratelimit-limit");
    const remaining = header(res, "ratelimit-remaining");
    quota = {
      used: limit !== null && remaining !== null ? limit - remaining : null,
      resetIn: header(res, "ratelimit-reset"),
    };
    if (res.status !== 200) {
      await res.arrayBuffer();
      if (res.status === 401 || res.status === 403) return { kind: "key", quota };
      if (res.status === 429) {
        const wait = header(res, "retry-after") ?? (remaining === 0 ? quota.resetIn : null) ?? 60;
        return { kind: "limited", retryAfter: Math.max(wait, 15), quota };
      }
      return { kind: res.status === 400 || res.status === 404 ? "unknown_stop" : "server", quota };
    }
    if ((header(res, "content-length") ?? 0) > MAX_BYTES) {
      signal.abort();
      return { kind: "server", quota };
    }
    const date = Date.parse(res.headers.get("date") ?? "");
    const body = new Uint8Array(await res.arrayBuffer());
    if (body.length > MAX_BYTES) return { kind: "server", quota };
    const read = await readDepartures(body, onDeparture, pause);
    if (!read.ok) return { kind: "server", quota };
    return { kind: "ok", serverTime: isFinite(date) ? date / 1000 : null, quota };
  } catch {
    return { kind: signal.signal.aborted ? "aborted" : "network", quota };
  } finally {
    clearTimeout(timer);
  }
}
