#!/usr/bin/env node
/**
 * Fills in the lines on the BUSY Bar.
 *
 *   npm run setup                      asks everything
 *   npm run setup -- --list            shows the lines on the bar
 *   npm run setup -- --key             copies PRIM_API_KEY to the bar
 *   npm run setup -- --slot 1 --line "metro 1" --stop "Nation" --directions "La Defense" --walk 7 [--name Defense]
 *   npm run setup -- --slot 1 --off    turns a line off (--walk 9 alone changes the walking time)
 *
 * The PRIM key is read from the PRIM_API_KEY environment variable and never shown.
 */
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { Bar } from "./lib/bar.mjs";
import { findLines, findStops, fold, probe, stopRefs } from "./lib/idfm.mjs";
import { lineRef, stopRef } from "./lib/refs.mjs";

const S = { type: "string" }, B = { type: "boolean" };
const { values: opt } = parseArgs({ options: { addr: S, slot: S, line: S, stop: S, directions: S, walk: S, name: S, list: B, key: B, off: B } });
const bar = new Bar(opt.addr);
const key = process.env.PRIM_API_KEY?.trim();
const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8];

const describe = (n, s) => `  ${n}. ${s.enabled ? `${s.mode} ${s.label}, stop ${s.stop_id}, ${s.directions || "all directions"}, ${s.walk_minutes} min walk` : "(off)"}`;
const needKey = () => { if (!key) throw new Error("PRIM_API_KEY is not set in this terminal."); };
const toMinutes = (text) => { const n = Number(text); if (!Number.isInteger(n) || n < 0 || n > 120 || text === "") throw new Error("Walking time: a whole number of minutes, 0 to 120."); return n; };

async function check(line, stop) {
  for (const ref of await stopRefs(stop)) {
    const seen = await probe(stopRef(ref), lineRef(line.id), key);
    await new Promise((ok) => setTimeout(ok, 250));
    if (seen.total > 0) return { ref, ...seen };
  }
  return null;
}

function warn(found) {
  if (!found) console.log("\n! PRIM returns nothing for this stop and line right now. Either no service at this hour, or no real-time coverage.");
  else if (found.live === 0) console.log("\n! Scheduled times only here: the bar will mark them with ~.");
  else console.log(`\nPRIM answers: ${found.total} departures, ${found.live} with a live time.`);
}

const slotValues = (line, stopId, directions, walk, name) => ({
  enabled: true, mode: line.mode, label: line.label.slice(0, 6), badge_color: line.color, badge_text: line.text,
  line_id: line.id, stop_id: stopId, directions, destination: name, walk_minutes: walk,
});

const save = async (slot, change) => {
  await bar.update((v) => { v[`slot${slot}`] = { ...v[`slot${slot}`], ...change }; });
  console.log(`Saved to line ${slot}. The app reads its settings at start: npm run app:run`);
};

const parseSlot = (text) => { const n = Number(text); if (!SLOTS.includes(n)) throw new Error("Slot: 1 to 8."); return n; };

async function direct() {
  const slot = parseSlot(opt.slot);
  if (opt.off) return save(slot, { enabled: false });
  if (!opt.line) return save(slot, { ...(opt.walk !== undefined && { walk_minutes: toMinutes(opt.walk) }), ...(opt.directions !== undefined && { directions: opt.directions }), ...(opt.name !== undefined && { destination: opt.name }) });
  needKey();
  const lines = (await findLines(opt.line)).filter((l) => l.exact);
  if (lines.length !== 1) throw new Error(`"${opt.line}" matches ${lines.length} lines: ${lines.map((l) => `${l.mode} ${l.label} (${l.network}, ${l.id})`).join("; ") || "none"}. Add the mode, or run npm run setup without options.`);
  const stops = await findStops(lines[0].id, opt.stop ?? "");
  const exact = stops.filter((s) => fold(s.name) === fold(opt.stop));
  const stop = exact.length === 1 ? exact[0] : stops.length === 1 ? stops[0] : null;
  if (!stop) throw new Error(`"${opt.stop}" matches ${stops.length} stops: ${stops.slice(0, 12).map((s) => `${s.name} (${s.town})`).join("; ")}`);
  const walk = toMinutes(opt.walk ?? "");
  const found = await check(lines[0], stop);
  warn(found);
  if (found) console.log(`Destinations now: ${found.destinations.map((d) => d.name).join(" | ")}`);
  await save(slot, slotValues(lines[0], found?.ref ?? (await stopRefs(stop))[0], opt.directions ?? "", walk, opt.name ?? ""));
}

async function interactive() {
  needKey();
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q) => (await rl.question(q)).trim();
  const pick = async (title, items, show) => {
    console.log(`\n${title}`);
    items.forEach((x, i) => console.log(`  ${i + 1}. ${show(x)}`));
    for (;;) { const n = Number(await ask("Number: ")); if (items[n - 1]) return items[n - 1]; }
  };
  const search = async (question, find, show) => {
    for (;;) {
      const q = await ask(question);
      if (!q) continue;
      const found = (await find(q)).slice(0, 20);
      if (found.length) return pick("Which one?", found, show);
      console.log("Nothing found.");
    }
  };
  try {
    for (;;) {
      const { values } = await bar.read();
      console.log("\nLines on the bar:");
      for (const n of SLOTS) console.log(describe(n, values[`slot${n}`]));
      if (!values.api_key) console.log("  ! The bar has no PRIM key yet: npm run setup -- --key");
      const answer = await ask("\nLine to set, 1 to 8 (Enter to finish): ");
      if (!answer) return;
      if (!SLOTS.includes(Number(answer))) continue;
      const slot = Number(answer);
      if (values[`slot${slot}`].enabled && /^o/i.test(await ask("Change it or turn it off? (change/off): "))) { await save(slot, { enabled: false }); continue; }

      const line = await search('\nLine, such as "metro 14", "RER A" or "72": ', findLines, (l) => `${l.mode} ${l.label}  ${l.network}`);
      const stop = await search("Stop name: ", (q) => findStops(line.id, q), (s) => `${s.name} (${s.town})`);
      const found = await check(line, stop);
      warn(found);
      if (!found && !/^y/i.test(await ask("Save it anyway? (y/n): "))) continue;

      let directions = "";
      if (found?.destinations.length) {
        console.log("\nDestinations seen now:");
        found.destinations.forEach((d, i) => console.log(`  ${i + 1}. ${d.name} (${d.count})`));
        console.log('Numbers to keep ("1,3"), names, "!Mitry" to exclude, or Enter for all.');
        const list = (await ask("Directions: ")).split(",").map((s) => s.trim()).filter(Boolean);
        directions = list.map((s) => found.destinations[Number(s) - 1]?.name.split(",")[0] ?? s).join(", ");
        if (Buffer.byteLength(directions) > 255) { console.log("Too long for the bar (255 bytes): use shorter parts of the names."); continue; }
      }
      let walk = null;
      while (walk === null) try { walk = toMinutes(await ask("Walking time from your door to the platform, in minutes: ")); } catch (e) { console.log(e.message); }
      const name = await ask("Name to show instead of the destination (Enter for automatic): ");
      await save(slot, slotValues(line, found?.ref ?? (await stopRefs(stop))[0], directions, walk, name.slice(0, 32)));
    }
  } finally { rl.close(); }
}

try {
  if (opt.key) { needKey(); await bar.update((v) => { v.api_key = key; }); console.log("PRIM key copied to the bar."); }
  else if (opt.list) { const { values } = await bar.read(); console.log(`PRIM key on the bar: ${values.api_key ? "yes" : "no"}`); for (const n of SLOTS) console.log(describe(n, values[`slot${n}`])); }
  else if (opt.slot) await direct();
  else await interactive();
} catch (e) { console.error(e.message); process.exitCode = 1; }
