import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ascii, fold, shorten } from "../src/lib/text.ts";
import { collect, directionFilter, parseTime, Headway, selectCatchable, toDeparture, KEEP, type Departure } from "../src/lib/departures.ts";
import { readDepartures, utf8 } from "../src/lib/siri.ts";
import { activeSeconds, backoff, freshness, isActive, parseClock, refreshInterval } from "../src/lib/pacing.ts";

const NOW = Date.parse("2026-12-22T13:05:32Z") / 1000;
const dep = (minutes: number, live = true, dest = "X"): Departure => ({ t: NOW + minutes * 60, live, dest });
const go = async () => true;
const visit = (call: object, journey: object = {}) => ({
  MonitoredVehicleJourney: { DestinationName: [{ value: "Nation" }], MonitoredCall: call, ...journey },
});

test("catchable: hides what the walk makes unreachable, soonest first", () => {
  const s = selectCatchable([dep(20), dep(3), dep(12)], NOW, 8 * 60, 60);
  assert.equal(s.kind, "ok");
  if (s.kind !== "ok") return;
  assert.deepEqual(s.options.map((o) => [o.minutes, o.leaveIn]), [[12, 180], [20, 660]]);
});

test("catchable: leaveIn of exactly zero still counts, one second less does not", () => {
  assert.equal(selectCatchable([dep(9)], NOW, 8 * 60, 60).kind, "ok");
  assert.equal(selectCatchable([dep(9)], NOW + 1, 8 * 60, 60).kind, "too_late");
});

test("catchable: too late, nothing, already gone", () => {
  assert.equal(selectCatchable([dep(2), dep(5)], NOW, 8 * 60, 60).kind, "too_late");
  assert.equal(selectCatchable([], NOW, 0, 0).kind, "none");
  assert.equal(selectCatchable([dep(-1)], NOW, 0, 0).kind, "none");
  assert.equal(selectCatchable([{ t: NaN, live: true, dest: "" }], NOW, 0, 0).kind, "none");
});

test("catchable: across midnight in Paris and in UTC", () => {
  for (const [now, then] of [["2026-12-22T23:55:00+01:00", "2026-12-23T00:10:00+01:00"], ["2026-12-22T23:55:00Z", "2026-12-23T00:10:00Z"]]) {
    const s = selectCatchable([{ t: parseTime(then)!, live: true, dest: "" }], parseTime(now)!, 600, 60);
    assert.ok(s.kind === "ok" && s.options[0].minutes === 15 && s.options[0].leaveIn === 240);
  }
});

test("times: UTC, offset, missing zone, empty", () => {
  assert.equal(parseTime("2026-12-22T14:11:00.000+01:00"), parseTime("2026-12-22T13:11:00.000Z"));
  assert.equal(parseTime("2026-12-22T13:11:00.000"), parseTime("2026-12-22T13:11:00Z"));
  for (const bad of ["", undefined, null, 5, "demain matin peut-etre"]) assert.equal(parseTime(bad), null);
});

test("visit: live estimate first, then arrival, then schedule marked not live", () => {
  const E = "2026-12-22T13:20:00Z", A = "2026-12-22T13:18:00Z";
  assert.deepEqual(toDeparture(visit({ ExpectedDepartureTime: E, AimedDepartureTime: A })), { t: parseTime(E), live: true, dest: "Nation" });
  assert.deepEqual(toDeparture(visit({ ExpectedDepartureTime: "", ExpectedArrivalTime: E, AimedDepartureTime: A })), { t: parseTime(E), live: true, dest: "Nation" });
  assert.deepEqual(toDeparture(visit({ AimedDepartureTime: A })), { t: parseTime(A), live: false, dest: "Nation" });
});

test("visit: cancelled, departed, missing fields and runs ending here are skipped", () => {
  const ExpectedDepartureTime = "2026-12-22T13:20:00Z";
  assert.equal(toDeparture(visit({ ExpectedDepartureTime, DepartureStatus: "cancelled" })), null);
  assert.equal(toDeparture(visit({ ExpectedDepartureTime, DepartureStatus: "departed" })), null);
  assert.equal(toDeparture(visit({ ExpectedDepartureTime, StopPointName: [{ value: "NATION" }] })), null);
  for (const v of [null, {}, { MonitoredVehicleJourney: {} }, visit({})]) assert.equal(toDeparture(v), null);
  assert.equal(toDeparture(visit({ ExpectedDepartureTime }, { DestinationName: [] }))?.dest, "");
});

test("directions: allow list, exclusions, accents", () => {
  const south = directionFilter("!Aeroport, !Mitry");
  assert.deepEqual(["Antony", "Mitry - Claye", "Aéroport Charles de Gaulle"].map(south), [true, false, false]);
  const orly = directionFilter("Orly");
  assert.ok(orly("Aéroport d'Orly") && !orly("Saint-Denis - Pleyel"));
  assert.ok(directionFilter(" , ")("Partout"));
});

test("collect: bounded, keeps catchable ones and remembers one unreachable", () => {
  const kept: Departure[] = [];
  for (const m of [40, 2, 30, 4, 20, 50, 10, 60, 70]) collect(kept, dep(m), NOW, 5 * 60, 60);
  assert.equal(kept.length, KEEP);
  assert.deepEqual(kept.map((d) => (d.t - NOW) / 60), [4, 10, 20, 30, 40]);
});

test("headway: average gap, unknown below three departures", () => {
  const h = new Headway();
  h.add(360); h.add(0);
  assert.equal(h.seconds, null);
  h.add(180);
  assert.equal(h.seconds, 180);
});

const load = async (name: string) => {
  const out: Departure[] = [];
  const bytes = new Uint8Array(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)));
  const r = await readDepartures(bytes, (d) => out.push(d), go);
  return { r, out, bytes };
};

test("siri: every real response matches a plain JSON.parse", async () => {
  for (const name of ["bus38", "rerb", "metro1", "metro14"]) {
    const { r, out, bytes } = await load(name);
    const all = JSON.parse(new TextDecoder().decode(bytes)).Siri.ServiceDelivery.StopMonitoringDelivery[0].MonitoredStopVisit;
    assert.equal(r.visits, all.length, name);
    assert.deepEqual(out, all.map(toDeparture).filter(Boolean), name);
  }
});

test("siri: real slots", async () => {
  const pick = async (name: string, dirs: string) => (await load(name)).out.filter((d) => directionFilter(dirs)(d.dest));
  assert.deepEqual([...new Set((await pick("metro1", "La Defense")).map((d) => d.dest))], ["La Défense (Grande Arche)"]);
  assert.deepEqual([...new Set((await load("metro14")).out.map((d) => d.dest))], ["Saint-Denis - Pleyel"], "trains ending at Orly are dropped");
  const south = new Set((await pick("rerb", "!Aeroport,!Mitry")).map((d) => d.dest));
  assert.ok(south.has("Antony") && south.has("Robinson") && ![...south].some((d) => /Mitry|Gaulle/.test(d)));
});

test("siri: braces and quotes in strings, truncated and foreign bodies", async () => {
  const run = async (s: string) => { const out: Departure[] = []; return { r: await readDepartures(new TextEncoder().encode(s), (d) => out.push(d), go), out }; };
  const v = JSON.stringify(visit({ ExpectedDepartureTime: "2026-12-22T13:20:00Z" }, { DestinationName: [{ value: 'A "}]{" \\' }] }));
  const body = `{"Siri":{"ServiceDelivery":{"StopMonitoringDelivery":[{"MonitoredStopVisit":[${v},${v}]}]}}}`;
  assert.deepEqual((await run(body)).out.map((d) => d.dest), ['A "}]{" \\', 'A "}]{" \\']);
  assert.equal((await run(body.slice(0, body.length - v.length))).out.length, 1);
  const broken = `{"Siri":{"ServiceDelivery":{"StopMonitoringDelivery":[{"MonitoredStopVisit":[${v},{"MonitoredVehicleJourney":oops},${v}, ${v}]}]}}}`;
  assert.equal((await run(broken)).out.length, 3);
  assert.equal((await run('{"message":"Unauthorized"}')).r.ok, false);
  assert.deepEqual((await run('{"Siri":{"ServiceDelivery":{"StopMonitoringDelivery":[{}]}}}')).r, { ok: true, visits: 0 });
  assert.equal(utf8("Ch\u00c3\u00a2telet \u00e2\u0080\u0099"), "Châtelet ’");
});

test("text: ASCII, markup, abbreviations", () => {
  assert.equal(ascii("Châtelet – Les Halles"), "Chatelet - Les Halles");
  assert.equal(ascii("Six Routes - <TRAMWAY>"), "Six Routes");
  assert.equal(fold("Saint-Rémy-lès-Chevreuse"), "saint remy les chevreuse");
  const w = (s: string) => s.length;
  assert.deepEqual(shorten("Mairie d'Issy", 9, w), { text: "M. d'Issy", fits: true });
  assert.deepEqual(shorten("Aéroport d'Orly", 9, w), { text: "Orly", fits: true });
  assert.deepEqual(shorten("Aéroport Charles de Gaulle Terminal 3-4-5-6 TGV", 9, w), { text: "CDG", fits: true });
  assert.equal(shorten("Villeneuve-la-Garenne", 9, w).fits, false);
});

test("pacing: active hours, budget, backoff, freshness", () => {
  assert.equal(parseClock("06:30:00"), 23400);
  assert.equal(parseClock("6h"), null);
  assert.ok(isActive(10, 0, 0) && isActive(3600, 7200, 5000) && !isActive(6000, 7200, 5000) && !isActive(5000, 6000, 7000));
  assert.equal(activeSeconds(0, 86400, 21600, 82800), 61200);
  const base = { configured: 60, budget: 900, requestsPerCycle: 4, activeLeft: 36000 };
  assert.equal(refreshInterval({ ...base, used: 100 }), 60);
  assert.equal(refreshInterval({ ...base, used: 600 }), 480);
  assert.equal(refreshInterval({ ...base, used: 600, activeLeft: 600 }), 60);
  assert.equal(refreshInterval({ ...base, used: 900 }), null);
  assert.deepEqual([1, 2, 5, 99].map(backoff), [15, 30, 300, 300]);
  assert.equal(freshness(50, false, 60), "live");
  assert.equal(freshness(120, false, 60), "stale");
  assert.equal(freshness(200, false, 480), "stale");
  assert.equal(freshness(20, true, 60), "stale");
  assert.equal(freshness(181, true, 60), "expired");
});
