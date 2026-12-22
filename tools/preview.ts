/**
 * Draws saved PRIM responses on the bar from this computer, with the app's own screens, and saves what the bar shows.
 *
 *   node tools/preview.ts <output folder> [address]
 *
 * Files ending in @10x are enlarged copies.
 *
 * Useful to check the layout without spending requests. The walking times here are examples.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { collect, directionFilter, selectCatchable, type Departure } from "../src/lib/departures.ts";
import { readDepartures } from "../src/lib/siri.ts";
import { makeBadge, type Mode } from "../src/ui/badge.ts";
import { doubleScreen, messageScreen, singleScreen, type Element, type Line, type LineState } from "../src/ui/screens.ts";

const [dir = "preview", addr = "10.0.4.20"] = process.argv.slice(2);
const api = `http://${addr}/api`;
const APP = "app.thymotep.paris_next_transit";
mkdirSync(dir, { recursive: true });

const now = Date.parse(JSON.parse(readFileSync(new URL("../test/fixtures/metro1.json", import.meta.url), "utf8")).Siri.ServiceDelivery.ResponseTimestamp) / 1000;
async function line(file: string, mode: Mode, label: string, bg: string, fg: string, directions: string, walk: number, choice = 0, name = ""): Promise<Line> {
  const kept: Departure[] = [];
  const wanted = directionFilter(directions);
  await readDepartures(new Uint8Array(readFileSync(new URL(`../test/fixtures/${file}.json`, import.meta.url))), (d) => { if (wanted(d.dest)) collect(kept, d, now, walk * 60, 60); }, async () => true);
  const s = selectCatchable(kept, now, walk * 60, 60);
  const o = s.kind === "ok" ? s.options[Math.min(choice, s.options.length - 1)] : null;
  const state: LineState = o && s.kind === "ok"
    ? { kind: "ok", minutes: o.minutes, leaveIn: o.leaveIn, live: o.dep.live, stale: false, dest: name || o.dep.dest, choice, count: Math.min(2, s.options.length) }
    : s.kind === "none" ? { kind: "none" } : { kind: "too_late", dest: "", every: null };
  return { badge: makeBadge(mode, label, bg, fg, true), small: makeBadge(mode, label, bg, fg, false), name, state, refreshing: false };
}
const bus = await line("bus38", "bus", "38", "#0055c8", "#ffffff", "Orleans", 2);
const cdg = await line("rerb", "rer", "B", "#3c91dc", "#ffffff", "Charles de Gaulle", 5);
const south = await line("rerb", "rer", "B", "#3c91dc", "#ffffff", "!Aeroport,!Mitry", 5, 1);
const m1 = await line("metro1", "metro", "1", "#ffbe00", "#000000", "Defense", 3);
const m14 = await line("metro14", "metro", "14", "#640082", "#ffffff", "Pleyel", 4);
const often: Line = { ...m1, state: { kind: "too_late", dest: "La Defense", every: 180 } };
const late: Line = { ...m14, state: { kind: "too_late", dest: "St-Denis", every: null } };
const tweak = (l: Line, s: object): Line => ({ ...l, state: { ...l.state, ...s } as LineState });

const screens: Record<string, Element[]> = {
  bus38: singleScreen(bus), rerb_cdg: singleScreen(cdg), rerb_south_following: singleScreen(south),
  metro1: singleScreen(m1), often: singleScreen(often), metro14: singleScreen(m14), too_late: singleScreen(late),
  scheduled: singleScreen(tweak(m1, { live: false, minutes: 12, leaveIn: 20 })), stale: singleScreen(tweak(m14, { stale: true })),
  none: singleScreen(tweak(late, { kind: "none" })), loading: singleScreen(tweak(late, { kind: "loading" })),
  two_a: doubleScreen([bus, cdg]), two_b: doubleScreen([m1, tweak(m14, { leaveIn: 20 })]), two_c: doubleScreen([south, tweak(m14, { stale: true })]),
  no_wifi: messageScreen("Pas de Wi-Fi", "Voir reglages"), bad_key: messageScreen("Cle PRIM refusee", "Voir reglages"),
  no_slot: messageScreen("Aucune ligne", "Voir reglages"), quota: messageScreen("Quota atteint", "Reprise auto"),
};

function png(rgb: Uint8Array, w: number, h: number, scale: number): Buffer {
  const W = w * scale, H = h * scale, raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const lit = scale < 4 || (x % scale !== 0 && y % scale !== 0);
    const p = (Math.floor(y / scale) * w + Math.floor(x / scale)) * 3;
    for (let k = 0; k < 3; k++) raw[y * (W * 3 + 1) + 1 + x * 3 + k] = lit ? rgb[p + 2 - k] : 0;
  }
  const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]); let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); const o = Buffer.alloc(d.length + 12); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE((c ^ 0xffffffff) >>> 0, d.length + 8); return o; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W); ihdr.writeUInt32BE(H, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const names = Object.keys(screens), sheet = new Uint8Array(72 * 2 * 3 * 18 * Math.ceil(names.length / 2) + 72 * 6);
for (const [i, name] of names.entries()) {
  await fetch(`${api}/display/draw?application_name=${APP}`, { method: "DELETE" });
  const r = await fetch(`${api}/display/draw`, { method: "POST", body: JSON.stringify({ application_name: APP, priority: 50, elements: screens[name] }) });
  if (!r.ok) throw new Error(`The bar refused to draw (${r.status}). Stop the running app first: npm run app:stop`);
  await new Promise((ok) => setTimeout(ok, 350));
  const shot = Buffer.from(await (await fetch(`${api}/screen?display=0`)).text(), "base64");
  if (shot.length !== 72 * 16 * 3) { console.log(name, "unexpected screen size", shot.length); continue; }
  writeFileSync(`${dir}/${name}.png`, png(shot, 72, 16, 1));
  writeFileSync(`${dir}/${name}@10x.png`, png(shot, 72, 16, 10));
  for (let y = 0; y < 16; y++) sheet.set(shot.subarray(y * 216, y * 216 + 216), ((Math.floor(i / 2) * 18 + y) * 144 + (i % 2) * 72) * 3);
}
await fetch(`${api}/display/draw?application_name=${APP}`, { method: "DELETE" });
writeFileSync(`${dir}/sheet.png`, png(sheet, 144, 18 * Math.ceil(names.length / 2), 6));
console.log(names.map((n, i) => `${i % 2 ? "R" : "L"}${Math.floor(i / 2) + 1} ${n}`).join(", "));
