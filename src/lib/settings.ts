import { parseClock } from "./pacing.ts";
import type { Mode } from "../ui/badge.ts";
import type { Language } from "../ui/strings.ts";

export const SLOTS = 8;

export interface SlotSettings {
  readonly mode: Mode;
  readonly label: string;
  readonly background: string;
  readonly text: string;
  readonly line: string;
  readonly stop: string;
  readonly directions: string;
  readonly name: string;
  /** Seconds from the door to the platform. */
  readonly walk: number;
}

export interface Settings {
  readonly key: string;
  readonly language: Language;
  readonly rotation: number;
  readonly perScreen: 1 | 2;
  readonly refresh: number;
  readonly from: number;
  readonly to: number;
  readonly budget: number;
  readonly margin: number;
  readonly slots: readonly SlotSettings[];
}

type Values = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const int = (v: unknown, fallback: number, min: number, max: number): number =>
  typeof v === "number" && isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
const color = (v: unknown, fallback: string): string => (/^#[0-9a-f]{6}/i.test(str(v)) ? str(v).slice(0, 7) : fallback);

/** "C01384" or a full reference. The trailing colon is part of the reference. */
export function lineRef(id: string): string {
  const s = id.trim();
  if (!s) return "";
  if (s.indexOf("STIF:") === 0) return s[s.length - 1] === ":" ? s : `${s}:`;
  return `STIF:Line::${s}:`;
}

/** "SP:462358" for a whole stop, "463159" for one platform, or a full reference. */
export function stopRef(id: string): string {
  const s = id.trim();
  if (!s) return "";
  if (s.indexOf("STIF:") === 0) return s[s.length - 1] === ":" ? s : `${s}:`;
  const area = /^SP:(\d+):?$/i.exec(s);
  return area ? `STIF:StopArea:SP:${area[1]}:` : `STIF:StopPoint:Q:${s}:`;
}

const MODES: readonly string[] = ["metro", "rer", "bus", "tram", "train"];

/** Settings document values to typed settings. Anything missing or invalid falls back to its default. */
export function readSettings(values: Values): Settings {
  const slots: SlotSettings[] = [];
  for (let i = 1; i <= SLOTS; i++) {
    const v = values[`slot${i}`] as Values | undefined;
    if (!v || v.enabled !== true) continue;
    const line = lineRef(str(v.line_id));
    const stop = stopRef(str(v.stop_id));
    if (!line || !stop) continue;
    slots.push({
      mode: (MODES.includes(str(v.mode)) ? str(v.mode) : "bus") as Mode,
      label: str(v.label) || "?",
      background: color(v.badge_color, "#0055C8"),
      text: color(v.badge_text, "#FFFFFF"),
      line,
      stop,
      directions: str(v.directions),
      name: str(v.destination),
      walk: int(v.walk_minutes, 5, 0, 120) * 60,
    });
  }
  return {
    key: str(values.api_key),
    language: values.language === "en" ? "en" : "fr",
    rotation: int(values.rotation_seconds, 8, 3, 120),
    perScreen: values.lines_per_screen === "2" ? 2 : 1,
    refresh: int(values.refresh_seconds, 60, 20, 900),
    from: parseClock(values.active_from) ?? 6 * 3600,
    to: parseClock(values.active_to) ?? 23 * 3600,
    budget: int(values.daily_budget, 900, 10, 100000),
    margin: int(values.margin_minutes, 1, 0, 30) * 60,
    slots,
  };
}
