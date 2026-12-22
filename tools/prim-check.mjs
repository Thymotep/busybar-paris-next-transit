#!/usr/bin/env node
/**
 * Calls PRIM once for one stop and line, and summarises what really came back.
 *
 *   PRIM_API_KEY=... node tools/prim-check.mjs <stop> <line> [--save file.json]
 *   node tools/prim-check.mjs SP:462358 C01371
 *
 * The key is read from the environment only, and never printed.
 */
import { writeFileSync } from "node:fs";
import { primUrl, stopRef, lineRef } from "./lib/refs.mjs";

const args = process.argv.slice(2);
const saveAt = args.indexOf("--save");
const save = saveAt >= 0 ? args.splice(saveAt, 2)[1] : null;
const [stop, line] = args;
const key = process.env.PRIM_API_KEY;
if (!key) { console.error("PRIM_API_KEY is not set."); process.exit(2); }
if (!stop || !line) { console.error("Usage: prim-check.mjs <stop> <line> [--save file]"); process.exit(2); }

const t0 = Date.now();
const res = await fetch(primUrl(stopRef(stop), lineRef(line)), { headers: { apikey: key }, signal: AbortSignal.timeout(15000) });
const text = await res.text();
console.log(`${stop} ${line}: HTTP ${res.status}, ${Buffer.byteLength(text)} bytes, ${Date.now() - t0} ms, length header ${res.headers.get("content-length")}, encoding ${res.headers.get("content-encoding")}`);
for (const [k, v] of res.headers) if (/limit|quota|retry/i.test(k)) console.log(`  ${k}: ${v}`);
if (save) writeFileSync(save, text);

let json;
try { json = JSON.parse(text); } catch { console.log("  not JSON:", text.slice(0, 200)); process.exit(1); }
const sd = json?.Siri?.ServiceDelivery;
const d = sd?.StopMonitoringDelivery?.[0];
console.log("  ResponseTimestamp", sd?.ResponseTimestamp, "ErrorCondition", JSON.stringify(d?.ErrorCondition));
const visits = d?.MonitoredStopVisit ?? [];
console.log(`  ${visits.length} visits`);
const v = (x) => (Array.isArray(x) ? x[0]?.value : x?.value) ?? x;
for (const x of visits) {
  const j = x.MonitoredVehicleJourney ?? {}, c = j.MonitoredCall ?? {};
  console.log("  ", JSON.stringify({ stop: x.MonitoringRef?.value, exp: c.ExpectedDepartureTime, aim: c.AimedDepartureTime, expArr: c.ExpectedArrivalTime, st: c.DepartureStatus, ast: c.ArrivalStatus, at: c.VehicleAtStop, dest: v(j.DestinationName), disp: v(c.DestinationDisplay), dir: v(j.DirectionName), dref: j.DirectionRef?.value, note: v(j.JourneyNote), here: v(c.StopPointName) }));
}
