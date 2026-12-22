import { toDeparture, type Departure } from "./departures.ts";

/**
 * Streams a SIRI Lite response one visit at a time.
 *
 * RER lines answer with about 100 KB. JSON.parse on that much runs the JS heap out of memory, which reboots the
 * whole BUSY Bar. The body therefore stays a byte array, which lives outside the heap, and only one visit
 * (about 1.5 KB) is parsed at a time.
 */

const QUOTE = 34;
const BACKSLASH = 92;
const COMMA = 44;
const OPEN = 123;
const CLOSE = 125;
const END_ARRAY = 93;

/** Bytes as text, one char per byte. JSON structure is ASCII, so this is safe to parse; see `utf8`. */
function latin1(bytes: Uint8Array, from: number, to: number): string {
  let out = "";
  for (let i = from; i < to; i += 512) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 512, to)) as unknown as number[]);
  }
  return out;
}

/** Repairs text decoded by `latin1`. */
export function utf8(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0xc2 || c > 0xef) out += text[i];
    else if (c < 0xe0) out += String.fromCharCode(((c & 0x1f) << 6) | (text.charCodeAt(++i) & 0x3f));
    else {
      out += String.fromCharCode(
        ((c & 0x0f) << 12) | ((text.charCodeAt(i + 1) & 0x3f) << 6) | (text.charCodeAt(i + 2) & 0x3f),
      );
      i += 2;
    }
  }
  return out;
}

export function find(bytes: Uint8Array, word: string, from = 0): number {
  const first = word.charCodeAt(0);
  for (let i = bytes.indexOf(first, from); i >= 0; i = bytes.indexOf(first, i + 1)) {
    let k = 1;
    while (k < word.length && bytes[i + k] === word.charCodeAt(k)) k++;
    if (k === word.length) return i;
  }
  return -1;
}

/** Index of the quote that closes the string opened at `open`. */
function endOfString(bytes: Uint8Array, open: number): number {
  let i = open;
  for (;;) {
    i = bytes.indexOf(QUOTE, i + 1);
    if (i < 0) return bytes.length;
    let slashes = 0;
    while (bytes[i - 1 - slashes] === BACKSLASH) slashes++;
    if (slashes % 2 === 0) return i;
  }
}

export interface SiriResult {
  /** False when the body is not a stop-monitoring response. */
  readonly ok: boolean;
  readonly visits: number;
}

/**
 * Calls `onDeparture` for every visit someone can board.
 * `pause` is awaited regularly so that a long response does not block input and the countdown.
 */
export async function readDepartures(
  bytes: Uint8Array,
  onDeparture: (departure: Departure) => void,
  pause: () => Promise<boolean>,
): Promise<SiriResult> {
  if (find(bytes, '"StopMonitoringDelivery"') < 0) return { ok: false, visits: 0 };
  const key = find(bytes, '"MonitoredStopVisit"');
  if (key < 0) return { ok: true, visits: 0 };

  let visits = 0;
  const take = (from: number, to: number): boolean => {
    try {
      const dep = toDeparture(JSON.parse(latin1(bytes, from, to)));
      if (dep) onDeparture({ t: dep.t, live: dep.live, dest: utf8(dep.dest) });
      return true;
    } catch {
      return false;
    }
  };

  // Fast path: visits all open with the same key, so jump from one to the next. A slice that does not parse
  // falls through to the full scan below, which starts again from there.
  let from = bytes.indexOf(91, key) + 1;
  if (from > 0 && bytes[from] === OPEN) {
    const colon = bytes.indexOf(58, from);
    const opening = colon > from && colon - from < 64 ? latin1(bytes, from, colon + 1) : "";
    while (opening) {
      let next = find(bytes, opening, from + 1);
      while (next >= 0 && bytes[next - 1] !== COMMA) next = find(bytes, opening, next + 1);
      if (next < 0 || !take(from, next - 1)) break;
      visits++;
      from = next;
      if (visits % 3 === 0 && !(await pause())) return { ok: false, visits };
    }
  }

  let depth = 0;
  let start = -1;
  for (let i = from; i > 0 && i < bytes.length; i++) {
    const c = bytes[i];
    if (c === QUOTE) i = endOfString(bytes, i);
    else if (c === OPEN) {
      if (depth++ === 0) start = i;
    } else if (c === CLOSE) {
      if (--depth === 0) {
        visits++;
        // One malformed visit must not lose the others.
        take(start, i + 1);
        if (visits % 3 === 0 && !(await pause())) return { ok: false, visits };
      }
    } else if (c === END_ARRAY && depth === 0) break;
  }
  return { ok: true, visits };
}
