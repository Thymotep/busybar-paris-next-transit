import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerFontMaps, textWidth } from "@busy-app/busy-lib";
import * as small from "../node_modules/@busy-app/busy-lib/dist/Utils/font/maps/small.json.js";
import { makeBadge, type Mode } from "../src/ui/badge.ts";
import { smallWidth } from "../src/ui/metrics.ts";
import { doubleScreen, messageScreen, singleScreen, type Line, type LineState } from "../src/ui/screens.ts";
import { setLanguage, t } from "../src/ui/strings.ts";
import { lineRef, readSettings, stopRef } from "../src/lib/settings.ts";
import * as tool from "../tools/lib/refs.mjs";

import * as big from "../node_modules/@busy-app/busy-lib/dist/Utils/font/maps/extra_large.json.js";
registerFontMaps(((big as { default?: unknown }).default ?? Object.values(big)[0]) as never);
registerFontMaps(((small as { default?: unknown }).default ?? Object.values(small)[0]) as never);

test("metrics: same widths as busy-lib", () => {
  for (const s of ["Gare du Nord", "M. d'Issy", "St-Denis", "Sortir 12'", "WMwm.,!?"]) assert.equal(smallWidth(s), textWidth(s, "small"), s);
});

test("badge: valid XPM2 within limits, symmetric outline", () => {
  for (const mode of ["metro", "rer", "bus", "tram", "train"] as Mode[]) for (const label of ["1", "14", "B", "183", "T3A", "N153", "?"]) for (const large of [true, false]) {
    const b = makeBadge(mode, label, "#640082", "#ffffff", large);
    const [sig, head, , , , ...rows] = b.xpm.split("\n");
    assert.equal(sig, "! XPM2");
    assert.equal(head, `${b.width} ${rows.length} 3 1`);
    assert.ok(rows.every((r) => r.length === b.width) && rows.length <= 16 && b.width <= 30, `${mode} ${label}`);
    const outline = rows.map((r) => r.indexOf("#") + "/" + [...r].reverse().indexOf("#"));
    assert.deepEqual(outline, [...outline].reverse());
  }
});

const line = (state: LineState, label = "183"): Line => ({ badge: makeBadge("bus", label, "#ffbe00", "#000000", true), small: makeBadge("bus", label, "#ffbe00", "#000000", false), name: "Orly", state, refreshing: false });
const ok = (o: object = {}): LineState => ({ kind: "ok", minutes: 14, leaveIn: 400, live: true, stale: false, dest: "Villeneuve-Saint-Georges", choice: 0, count: 2, ...o });

test("screens: ASCII text, unique ids, scheduled and stale never look live", () => {
  const all = [ok(), ok({ minutes: 150 }), ok({ live: false }), ok({ stale: true }), ok({ leaveIn: 5 }), ...(["none", "loading", "unknown_stop"] as const).map((kind) => ({ kind })), { kind: "too_late", dest: "Clé", every: 180 }, { kind: "too_late", dest: "", every: null }];
  for (const s of all) for (const els of [singleScreen(line(s as LineState)), doubleScreen([line(s as LineState), line(s as LineState, "14")])]) {
    assert.equal(new Set(els.map((e) => e.id)).size, els.length);
    for (const e of els) if (e.type === "text") assert.match(String(e.text), /^[\x20-\x7e]+$/);
  }
  for (const label of ["1", "14", "183", "N153"]) for (const minutes of [5, 11, 22, 99, 150]) for (const live of [true, false]) {
    const els = singleScreen(line(ok({ minutes, live, leaveIn: (minutes - 4) * 60 }), label));
    const hint = els.find((e) => e.id === "hint") ?? { x: 0, text: "" }, min = els.find((e) => e.id === "min")!;
    assert.ok(Number(hint.x) + smallWidth(String(hint.text)) <= 69 - textWidth(String(min.text), "extra_large"), `${label} ${min.text} ${hint.text}`);
  }
  const get = (s: LineState, id: string) => singleScreen(line(s)).find((e) => e.id === id)!;
  assert.equal(get(ok({ live: false }), "min").text, "~14");
  assert.notEqual(get(ok({ stale: true }), "min").color, get(ok(), "min").color);
  assert.equal(get(ok({ leaveIn: 59 }), "hint").text, "Sortir !");
  assert.equal(get(ok({ leaveIn: 60 }), "hint").text, "Sortir 1'");
  assert.ok(messageScreen("Clé", "x").every((e) => /^[\x20-\x7e]+$/.test(String(e.text))));
});

test("settings: schema defaults, invalid values, references", () => {
  const schema = JSON.parse(readFileSync(new URL("../src/appmeta/settings.json", import.meta.url), "utf8"));
  const defaults = (fields: Record<string, any>): Record<string, unknown> => Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.type === "group" ? defaults(f.fields) : f.default]));
  assert.equal(schema.fields.api_key.sensitive, true);
  assert.equal(schema.fields.api_key.default, "");
  const values = defaults(schema.fields) as Record<string, any>;
  assert.deepEqual(readSettings(values), { key: "", language: "fr", rotation: 8, perScreen: 1, refresh: 60, from: 21600, to: 82800, budget: 900, margin: 60, slots: [] });
  values.slot3 = { ...values.slot3, enabled: true, line_id: "C01371", stop_id: "SP:462358", walk_minutes: 7, label: "1", badge_color: "nope" };
  values.slot4 = { ...values.slot4, enabled: true };
  const [slot, ...rest] = readSettings(values).slots;
  assert.equal(rest.length, 0, "a slot without ids is ignored");
  assert.deepEqual([slot.line, slot.stop, slot.walk, slot.background], ["STIF:Line::C01371:", "STIF:StopArea:SP:462358:", 420, "#0055C8"]);
  assert.deepEqual(readSettings({}).slots, []);
  for (const id of ["SP:462358", "463159", "STIF:StopPoint:Q:463159"]) assert.equal(stopRef(id), tool.stopRef(id));
  assert.equal(lineRef("C01371"), tool.lineRef("C01371"));
});

test("languages: ASCII texts that fit the screen", () => {
  for (const language of ["en", "fr"] as const) {
    setLanguage(language);
    for (const [name, text] of Object.entries(t)) {
      assert.match(text, /^[\x20-\x7e]+$/);
      assert.ok(smallWidth(text) <= 72, `${language} ${name}`);
    }
  }
});
