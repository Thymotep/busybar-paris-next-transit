import type { Badge } from "./badge.ts";
import { sprite } from "./badge.ts";
import { smallWidth } from "./metrics.ts";
import { t } from "./strings.ts";
import { ascii, shorten } from "../lib/text.ts";

/** A display element, as POST /api/display/draw takes it. */
export type Element = { readonly id: string; readonly type: string } & Record<string, unknown>;

export type LineState =
  | { readonly kind: "loading" | "none" | "unknown_stop" }
  | {
      readonly kind: "too_late";
      readonly dest: string;
      /** Average seconds between departures, when known. */
      readonly every: number | null;
    }
  | {
      readonly kind: "ok";
      readonly minutes: number;
      /** Seconds before having to leave. */
      readonly leaveIn: number;
      readonly live: boolean;
      readonly stale: boolean;
      readonly dest: string;
      /** 0 for the next catchable departure, 1 for the following one. */
      readonly choice: number;
      readonly count: number;
    };

export interface Line {
  readonly badge: Badge;
  readonly small: Badge;
  /** Name shown when there is no departure to read a destination from. */
  readonly name: string;
  readonly state: LineState;
  readonly refreshing: boolean;
}

const WHITE = "#FFFFFFFF";
const GREY = "#909090FF";
const GREEN = "#40E060FF";
const AMBER = "#FFC000FF";
const RED = "#FF5020FF";
const BLUE = "#50A0FFFF";

/** Under this many seconds, leaving is soon. */
const SOON = 300;

/** Up to this gap in seconds, a line counts as frequent. */
const FREQUENT = 8 * 60;

type Urgency = "now" | "soon" | "calm";
const urgency = (leaveIn: number): Urgency => (leaveIn < 60 ? "now" : leaveIn < SOON ? "soon" : "calm");
const COLOR: Record<Urgency, string> = { now: RED, soon: AMBER, calm: GREEN };

/** Shapes differ as well as colors: double arrow = go now, single arrow = soon, dot = there is time. */
const SYMBOL: Record<Urgency | "stale", readonly string[]> = {
  now: ["#.#..", ".#.#.", "..#.#", ".#.#.", "#.#.."],
  soon: [".#...", "..#..", "...#.", "..#..", ".#..."],
  calm: [".....", ".##..", ".##..", ".....", "....."],
  stale: [".##..", "...#.", "..#..", ".....", "..#.."],
};

const small = (id: string, x: number, y: number, text: string, color: string, extra?: object): Element => ({
  id, type: "text", x, y, align: "top_left", font: "small", text, color, ...extra,
});

/** Destination text: abbreviated to fit, scrolled only when that is not enough. */
function destination(id: string, x: number, y: number, width: number, text: string, color: string): Element {
  const s = shorten(text || "?", width, smallWidth);
  return small(id, x, y, s.text || "?", color, s.fits ? undefined : { width, scroll_rate: 600, scroll_start_delay: 1500, scroll_repeat_delay: 2500 });
}

const minutesText = (minutes: number, live: boolean): string => (live ? "" : "~") + (minutes > 99 ? "99+" : String(minutes));

function fallback(state: LineState): { text: string; color: string } {
  if (state.kind === "too_late") {
    // On a frequent line the walk can be longer than PRIM looks ahead: how often it runs is then what helps.
    return state.every !== null && state.every <= FREQUENT
      ? { text: `${t.every} ${Math.max(1, Math.round(state.every / 60))}'`, color: BLUE }
      : { text: t.tooLate, color: AMBER };
  }
  if (state.kind === "unknown_stop") return { text: t.unknownStop, color: RED };
  if (state.kind === "none") return { text: t.none, color: GREY };
  return { text: t.loading, color: GREY };
}

/** Width, at most, of digits, "~" and "+" in the `extra_large` font. */
const bigWidth = (text: string): number => {
  let w = 0;
  for (const c of text) w += c === "1" ? 5 : 8;
  return w;
};

/** When to leave, shortened beside a wide badge and a wide number so that it never runs into them. Empty if nothing fits. */
function leaveText(minutes: number, room: number): string {
  for (const text of [`${t.leave} ${minutes}'`, `${t.leave} ${minutes}`, `> ${minutes}'`]) if (smallWidth(text) <= room) return text;
  return "";
}

/** One line over the whole screen. */
export function singleScreen(line: Line): Element[] {
  const { badge, state } = line;
  const x = badge.width + 4;
  const out: Element[] = [{ id: "badge", type: "xpmbitmap", x: 1, y: 1, align: "top_left", data: badge.xpm }];
  if (state.kind !== "ok") {
    const f = fallback(state);
    const room = 71 - x;
    const name = line.name || (state.kind === "too_late" ? state.dest : "");
    if (name) out.push(destination("dest", x, 0, room, name, WHITE), small("hint", x, 7, f.text, f.color));
    else out.push(destination("dest", x, 4, room, f.text, f.color));
    return out;
  }
  const number = minutesText(state.minutes, state.live);
  const room = 71 - 3 - bigWidth(number) - 1 - x;
  const go = urgency(state.leaveIn);
  const hint = line.refreshing
    ? { text: t.updating, color: BLUE }
    : state.stale
      ? { text: t.stale, color: GREY }
      : go === "now"
        ? { text: t.leaveNow, color: COLOR.now }
        : { text: leaveText(Math.floor(state.leaveIn / 60), room), color: COLOR[go] };
  out.push(
    destination("dest", x, 0, room, state.dest || line.name, WHITE),
    ...(hint.text ? [small("hint", x, 7, hint.text, hint.color)] : []),
    { id: "min", type: "text", x: 69, y: 1, align: "top_right", font: "extra_large", text: number, color: state.stale ? GREY : WHITE },
    { id: "unit", type: "text", x: 69, y: 1, align: "top_left", font: "small", text: "'", color: GREY },
  );
  if (state.count > 1) {
    const dots = state.choice === 0 ? ["WW.oo"] : ["oo.WW"];
    out.push({ id: "dots", type: "xpmbitmap", x: 63, y: 14, align: "top_left", data: `! XPM2\n5 1 3 1\n. c none\nW c #ffffff\no c #505050\n${dots[0]}` });
  }
  return out;
}

/** Two compact rows. */
export function doubleScreen(lines: readonly Line[]): Element[] {
  const out: Element[] = [];
  lines.forEach((line, i) => {
    const y = i === 0 ? 0 : 9;
    const { small: badge, state } = line;
    const x = badge.width + 3;
    out.push({ id: `badge${i}`, type: "xpmbitmap", x: 0, y, align: "top_left", data: badge.xpm });
    if (state.kind !== "ok") {
      const f = fallback(state);
      const name = line.name || (state.kind === "too_late" ? state.dest : "");
      const room = 72 - x;
      const both = name ? `${shorten(name, room - smallWidth(` ${f.text}`), smallWidth).text} ${f.text}` : f.text;
      out.push(destination(`dest${i}`, x, y - 1, room, smallWidth(both) <= room ? both : f.text, f.color));
      return;
    }
    const go = urgency(state.leaveIn);
    const number = minutesText(state.minutes, state.live);
    const color = state.stale ? GREY : COLOR[go];
    out.push(
      destination(`dest${i}`, x, y - 1, 64 - smallWidth(number) - 2 - x, state.dest || line.name, WHITE),
      { id: `min${i}`, type: "text", x: 65, y: y - 1, align: "top_right", font: "small", text: number, color },
      { id: `go${i}`, type: "xpmbitmap", x: 67, y: y + 1, align: "top_left", data: sprite(SYMBOL[state.stale ? "stale" : go], color.slice(0, 7)) },
    );
  });
  return out;
}

/** What happened, and what to do next. */
export function messageScreen(title: string, action: string): Element[] {
  const line = (id: string, y: number, text: string, color: string): Element => ({
    id, type: "text", x: 36, y, align: "top_mid", font: "small", text: ascii(text), color,
  });
  return [line("title", 0, title, WHITE), line("action", 7, action, AMBER)];
}
