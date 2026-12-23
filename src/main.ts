import { device } from "@shared/device";
import manifest from "./appmeta/manifest.json";
import { collect, directionFilter, Headway, selectCatchable, type Departure } from "./lib/departures.ts";
import { activeSeconds, backoff, DAY, freshness, isActive, refreshInterval } from "./lib/pacing.ts";
import { fetchDepartures } from "./lib/prim.ts";
import { readSettings, type Settings, type SlotSettings } from "./lib/settings.ts";
import { makeBadge } from "./ui/badge.ts";
import { Painter } from "./ui/painter.ts";
import { setLanguage, t as text } from "./ui/strings.ts";
import { doubleScreen, messageScreen, singleScreen, type Element, type Line, type LineState } from "./ui/screens.ts";

const APP = manifest.id;
const TICK_MS = 1000;
/** Pause between two PRIM requests, well under the limit of 5 per second. */
const REQUEST_GAP = 1;
const MANUAL_GAP = 15;
const HOLD = 20;
/** Outside the active hours the screen is black, except for this long after the start or a button. */
const PEEK = 10;
/** After a refused key, try again this often: the key may have been fixed on PRIM's side. */
const KEY_RETRY = 1800;

/** One stop and line. Slots that share both share its requests. */
interface Feed {
  readonly stop: string;
  readonly line: string;
  readonly slots: Slot[];
  /** Time of the last good answer, 0 before the first. */
  okAt: number;
  dueAt: number;
  unknownStop: boolean;
}

interface Slot {
  readonly settings: SlotSettings;
  readonly wanted: (dest: string) => boolean;
  readonly badge: Line["badge"];
  readonly small: Line["small"];
  readonly feed: Feed;
  departures: Departure[];
  /** Average seconds between departures, for when none can be caught. */
  every: number | null;
  lastDest: string;
}

type Problem = "wifi" | "key" | "quota" | "server" | null;

const report = (err: unknown) => console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);

function build(settings: Settings): { slots: Slot[]; feeds: Feed[] } {
  const feeds: Feed[] = [];
  const slots = settings.slots.map((s): Slot => {
    let feed = feeds.find((f) => f.stop === s.stop && f.line === s.line);
    if (!feed) {
      feed = { stop: s.stop, line: s.line, slots: [], okAt: 0, dueAt: 0, unknownStop: false };
      feeds.push(feed);
    }
    const slot: Slot = {
      settings: s,
      wanted: directionFilter(s.directions),
      badge: makeBadge(s.mode, s.label, s.background, s.text, true),
      small: makeBadge(s.mode, s.label, s.background, s.text, false),
      feed,
      departures: [],
      every: null,
      lastDest: "",
    };
    feed.slots.push(slot);
    return slot;
  });
  return { slots, feeds };
}

function run(settings: Settings, painter: Painter, onExit: () => void): (event: BusyInputEvent) => void {
  const { slots, feeds } = build(settings);
  const pages = Math.ceil(slots.length / settings.perScreen);

  let stopped = false;
  /** Server time minus device time, in seconds. */
  let drift = 0;
  let page = 0;
  let choice = 0;
  let turnAt = 0;
  let problem: Problem = settings.key ? null : "key";
  let failures = 0;
  let quietUntil = 0;
  let used = 0;
  let resetAt = 0;
  let interval = settings.refresh;
  let request: AbortController | null = null;
  let manualAt = 0;
  let refreshing: Feed | null = null;
  let peekUntil = Date.now() / 1000 + PEEK;

  const now = () => Date.now() / 1000 + drift;
  const clock = () => {
    const d = new Date(Date.now() + drift * 1000);
    return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
  };
  const active = () => isActive(clock(), settings.from, settings.to);
  const shownSlots = () => slots.slice(page * settings.perScreen, (page + 1) * settings.perScreen);

  function pace(t: number): void {
    if (resetAt && t >= resetAt) {
      used = 0;
      resetAt = 0;
      if (problem === "quota") problem = null;
    }
    const left = (resetAt || (Math.floor(t / DAY) + 1) * DAY) - t;
    const next = refreshInterval({
      configured: settings.refresh,
      used,
      budget: settings.budget,
      requestsPerCycle: feeds.length,
      activeLeft: activeSeconds(clock(), left, settings.from, settings.to),
    });
    if (next === null) {
      problem = "quota";
      quietUntil = t + left;
    } else interval = next;
  }

  async function poll(feed: Feed): Promise<void> {
    const controller = new AbortController();
    request = controller;
    const fresh = feed.slots.map((): Departure[] => []);
    const gaps = feed.slots.map(() => new Headway());
    const t = now();
    const result = await fetchDepartures(feed.stop, feed.line, settings.key, controller, (dep) => {
      feed.slots.forEach((slot, i) => {
        if (dep.t < t || !slot.wanted(dep.dest)) return;
        collect(fresh[i], dep, t, slot.settings.walk, settings.margin);
        gaps[i].add(dep.t);
        slot.lastDest = dep.dest;
      });
    }, async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return !stopped;
    });
    request = null;
    refreshing = null;
    if (stopped) return;

    used = result.quota.used ?? used + 1;
    if (result.quota.resetIn !== null) resetAt = now() + result.quota.resetIn;

    if (result.kind === "ok" || result.kind === "unknown_stop") {
      if (result.kind === "ok" && result.serverTime !== null) {
        // The Date header has whole seconds and the answer took a moment: ignore small differences.
        const off = result.serverTime + 0.5 - Date.now() / 1000;
        if (Math.abs(off - drift) > 3) drift = off;
      }
      feed.unknownStop = result.kind === "unknown_stop";
      feed.slots.forEach((slot, i) => {
        slot.departures = fresh[i];
        slot.every = gaps[i].seconds;
      });
      feed.okAt = now();
      failures = 0;
      problem = null;
      pace(now());
      feed.dueAt = now() + interval;
      quietUntil = Math.max(quietUntil, now() + REQUEST_GAP);
      return;
    }

    failures++;
    console.warn(`${APP}: refresh failed (${result.kind}), ${failures} in a row`);
    if (result.kind === "key") {
      problem = "key";
      quietUntil = now() + KEY_RETRY;
    } else if (result.kind === "limited") {
      problem = "quota";
      quietUntil = now() + result.retryAfter;
    } else {
      problem = result.kind === "server" ? "server" : (await online()) ? "server" : "wifi";
      quietUntil = now() + backoff(failures);
    }
  }

  async function online(): Promise<boolean> {
    try {
      return (await device.WifiStatusGet()).state === "connected";
    } catch {
      return true;
    }
  }

  function pollIfDue(): void {
    const t = now();
    if (request || !settings.key || t < quietUntil || !active()) return;
    if (problem === "quota") problem = null;
    let due: Feed | null = null;
    for (const f of feeds) if (f.dueAt <= t && (!due || f.dueAt < due.dueAt)) due = f;
    if (due) {
      // Taken before the request, so that an unexpected error cannot cause a tight loop.
      due.dueAt = t + interval;
      void poll(due).catch((err) => {
        request = null;
        quietUntil = now() + backoff(++failures);
        report(err);
      });
    }
  }

  function lineState(slot: Slot): LineState {
    const { feed } = slot;
    const t = now();
    if (feed.unknownStop) return { kind: "unknown_stop" };
    if (!feed.okAt) return { kind: "loading" };
    const age = freshness(t - feed.okAt, failures > 0, interval);
    if (age === "expired") return { kind: "loading" };
    const found = selectCatchable(slot.departures, t, slot.settings.walk, settings.margin);
    if (found.kind === "too_late") return { kind: "too_late", dest: slot.lastDest, every: slot.every };
    if (found.kind === "none") return { kind: "none" };
    const picked = Math.min(choice, found.options.length - 1);
    const o = found.options[picked];
    return {
      kind: "ok",
      minutes: o.minutes,
      leaveIn: o.leaveIn,
      live: o.dep.live,
      stale: age === "stale",
      dest: slot.settings.name || o.dep.dest,
      choice: picked,
      count: Math.min(2, found.options.length),
    };
  }

  function screen(): Element[] {
    if (slots.length === 0) return messageScreen(text.noSlot, text.openSettings);
    if (!settings.key) return messageScreen(text.noKey, text.openSettings);
    if (!active()) {
      if (Date.now() / 1000 >= peekUntil) return [];
      const h = Math.floor(settings.from / 3600);
      const m = Math.floor(settings.from / 60) % 60;
      return messageScreen(text.paused, `${text.resumesAt} ${h}:${m < 10 ? "0" : ""}${m}`);
    }
    const lines = shownSlots().map((slot): Line => ({
      badge: slot.badge,
      small: slot.small,
      name: slot.settings.name,
      state: lineState(slot),
      refreshing: refreshing === slot.feed,
    }));
    if (problem && lines.every((l) => l.state.kind === "loading")) {
      if (problem === "wifi") return messageScreen(text.noWifi, text.openSettings);
      if (problem === "key") return messageScreen(text.badKey, text.openSettings);
      if (problem === "quota") return messageScreen(text.quota, text.resumes);
      return messageScreen(text.serverDown, text.retrying);
    }
    return settings.perScreen === 2 ? doubleScreen(lines) : singleScreen(lines[0]);
  }

  function turn(step: number): void {
    page = (page + step + pages) % pages;
    choice = 0;
  }

  function tick(): void {
    const t = now();
    if (pages > 1) {
      if (!turnAt) turnAt = t + settings.rotation;
      else if (t >= turnAt) {
        turn(1);
        turnAt = t + settings.rotation;
      }
    }
    painter.show(screen());
    pollIfDue();
  }

  const timer = setInterval(() => {
    try {
      tick();
    } catch (err) {
      report(err);
    }
  }, TICK_MS);
  tick();

  return (event) => {
    if (stopped) return;
    if (event.key !== "back" && !active()) {
      peekUntil = Date.now() / 1000 + PEEK;
      painter.show(screen());
      return;
    }
    if (event.key === "encoder") {
      if (pages < 2) return;
      turn(event.delta);
      turnAt = now() + HOLD;
    } else if (event.action !== "short") {
      return;
    } else if (event.key === "ok") {
      choice = choice === 0 ? 1 : 0;
      turnAt = now() + HOLD;
    } else if (event.key === "start") {
      const t = now();
      if (t - manualAt < MANUAL_GAP || slots.length === 0) return;
      manualAt = t;
      // Quota blocks stay: asking again would only waste requests.
      if (problem !== "quota") quietUntil = 0;
      for (const slot of shownSlots()) slot.feed.dueAt = 0;
      refreshing = shownSlots()[0].feed;
      pollIfDue();
    } else {
      stopped = true;
      clearInterval(timer);
      request?.abort();
      onExit();
      return;
    }
    painter.show(screen());
  };
}

function main(): void {
  const painter = new Painter(APP, report);
  let handle: ((event: BusyInputEvent) => void) | null = null;
  let closed = false;

  const unbind = listen("input", (event) => {
    if (handle) handle(event);
    else if (event.key === "back" && event.action === "short") close();
  });

  // Not from inside the input handler: with nothing else left, the unbind stops the app on the spot.
  function close(): void {
    if (closed) return;
    closed = true;
    setTimeout(unbind, 0);
  }

  painter.show(messageScreen("Next Transit", "..."));
  device.AppsSettingsGet({ app_id: APP }).then((doc) => {
    if (closed) return;
    const settings = readSettings(doc.values as Record<string, unknown>);
    setLanguage(settings.language);
    handle = run(settings, painter, close);
  }).catch((err) => {
    report(err);
    if (!closed) painter.show(messageScreen("Settings error", "Restart the app"));
  });
}

main();
