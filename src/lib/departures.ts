import { fold } from "./text.ts";

/** One departure, reduced to what the app needs. */
export interface Departure {
  /** Departure time, epoch seconds. */
  readonly t: number;
  /** True for a live estimate, false for a scheduled time only. */
  readonly live: boolean;
  readonly dest: string;
}

/** ISO 8601 to epoch seconds, or null. A timestamp without a zone is UTC, as PRIM documents. */
export function parseTime(value: unknown): number | null {
  if (typeof value !== "string" || value.length < 16) return null;
  const zoned = /(Z|[+-]\d\d:?\d\d)$/.test(value) ? value : `${value}Z`;
  const ms = Date.parse(zoned);
  return isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** SIRI text: `[{ value }]`, `{ value }` or a bare string, depending on the operator. */
export function siriText(value: unknown): string {
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first === "string") return first;
  const inner = (first as { value?: unknown } | null | undefined)?.value;
  return typeof inner === "string" ? inner : "";
}

type Loose = Record<string, unknown> | null | undefined;

/** One MonitoredStopVisit to a departure, or null when nobody can board it. */
export function toDeparture(visit: unknown): Departure | null {
  const journey = (visit as Loose)?.MonitoredVehicleJourney as Loose;
  const call = journey?.MonitoredCall as Loose;
  if (!journey || !call) return null;

  const status = `${String(call.DepartureStatus ?? "")} ${String(call.ArrivalStatus ?? "")}`.toLowerCase();
  if (status.includes("cancel") || status.includes("departed")) return null;

  const live = parseTime(call.ExpectedDepartureTime) ?? parseTime(call.ExpectedArrivalTime);
  const t = live ?? parseTime(call.AimedDepartureTime);
  if (t === null) return null;

  const dest =
    siriText(journey.DestinationName) || siriText(call.DestinationDisplay) || siriText(journey.DirectionName);

  // At a terminus PRIM also lists the vehicles that end their run there.
  const here = fold(siriText(call.StopPointName));
  if (here && fold(dest) === here) return null;

  return { t, live: live !== null, dest };
}

/**
 * Direction filter: destinations separated by commas, matched on part of the name.
 * "!Mitry" excludes. With exclusions only, everything else is allowed. Empty allows all.
 */
export function directionFilter(spec: string): (dest: string) => boolean {
  const allow: string[] = [];
  const deny: string[] = [];
  for (const raw of spec.split(",")) {
    const word = raw.trim();
    const name = fold(word);
    if (name) (word[0] === "!" ? deny : allow).push(name);
  }
  return (dest) => {
    const name = fold(dest);
    if (deny.some((d) => name.includes(d))) return false;
    return allow.length === 0 || allow.some((a) => name.includes(a));
  };
}

export interface Option {
  readonly dep: Departure;
  /** Whole minutes until departure. */
  readonly minutes: number;
  /** Seconds left before having to leave home, never negative. */
  readonly leaveIn: number;
}

export type Selection =
  | { readonly kind: "ok"; readonly options: readonly Option[] }
  /** Departures exist, but the walk is longer than the wait. */
  | { readonly kind: "too_late" }
  | { readonly kind: "none" };

/**
 * What can still be caught, soonest first.
 * leaveIn = departure - now - walk - margin; catchable when leaveIn >= 0. All values are epoch seconds or seconds.
 */
export function selectCatchable(
  departures: readonly Departure[],
  now: number,
  walk: number,
  margin: number,
): Selection {
  let upcoming = false;
  const options: Option[] = [];
  for (const dep of departures) {
    if (!isFinite(dep.t) || dep.t < now) continue;
    upcoming = true;
    const leaveIn = dep.t - now - walk - margin;
    if (leaveIn >= 0) options.push({ dep, leaveIn, minutes: Math.floor((dep.t - now) / 60) });
  }
  if (options.length > 0) {
    options.sort((a, b) => a.dep.t - b.dep.t);
    return { kind: "ok", options };
  }
  return { kind: upcoming ? "too_late" : "none" };
}

/** Average gap between departures in seconds, or null when fewer than three are known. */
export class Headway {
  private first = Infinity;
  private last = 0;
  private count = 0;
  add(t: number): void {
    this.first = Math.min(this.first, t);
    this.last = Math.max(this.last, t);
    this.count++;
  }
  get seconds(): number | null {
    return this.count < 3 ? null : (this.last - this.first) / (this.count - 1);
  }
}

export const KEEP = 5;

/**
 * Keeps a short list per slot: catchable departures first, plus the latest unreachable one so "too late" can be
 * told from "nothing". Departures never become catchable again, so dropping the rest loses nothing.
 */
export function collect(kept: Departure[], dep: Departure, now: number, walk: number, margin: number): void {
  if (dep.t < now) return;
  const catchable = dep.t - now - walk - margin >= 0;
  if (!catchable) {
    const i = kept.findIndex((d) => d.t - now - walk - margin < 0);
    if (i < 0) kept.push(dep);
    else if (kept[i].t < dep.t) kept[i] = dep;
  } else {
    kept.push(dep);
  }
  kept.sort((a, b) => a.t - b.t);
  if (kept.length > KEEP) kept.pop();
}
