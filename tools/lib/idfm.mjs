/** Line and stop search in the Île-de-France Mobilités open datasets. No key needed. */
import { PRIM_URL, primUrl } from "./refs.mjs";

const DATASETS = "https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets";

export const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const quote = (s) => `'${String(s).replace(/['\\]/g, " ")}'`;

async function records(dataset, where, limit = 100) {
  const url = `${DATASETS}/${dataset}/records?${new URLSearchParams({ where, limit: String(limit) })}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${dataset}: HTTP ${res.status}`);
  return (await res.json()).results ?? [];
}

const MODE_WORDS = { metro: "metro", rer: "rer", bus: "bus", noctilien: "bus", tram: "tram", tramway: "tram", train: "train", transilien: "train", ligne: "", line: "" };

function modeOf(r) {
  if (r.transportmode === "rail") return fold(r.networkname) === "rer" ? "rer" : "train";
  return { metro: "metro", tram: "tram", bus: "bus" }[r.transportmode] ?? "train";
}

/** "metro 1", "RER B", "38". Exact numbers first. */
export async function findLines(query) {
  const words = fold(query).split(" ").filter(Boolean);
  const mode = words.map((w) => MODE_WORDS[w]).find(Boolean);
  const name = words.filter((w) => !(w in MODE_WORDS)).join(" ") || words.join(" ");
  const rows = await records("referentiel-des-lignes", `status='active' and (shortname_line=${quote(name.toUpperCase())} or shortname_line=${quote(name)} or search(name_line, ${quote(name)}))`);
  return rows
    .map((r) => ({
      id: r.id_line, label: r.shortname_line, mode: modeOf(r), network: r.networkname ?? r.operatorname ?? "",
      color: `#${(r.colourweb_hexa ?? "0055c8").toUpperCase()}`, text: `#${(r.textcolourweb_hexa ?? "ffffff").toUpperCase()}`,
      exact: fold(r.shortname_line) === name,
    }))
    .filter((l) => !mode || l.mode === mode)
    .sort((a, b) => Number(b.exact) - Number(a.exact));
}

/** Stops of one line, platforms of the same place grouped together. */
export async function findStops(lineId, query) {
  const rows = await records("arrets-lignes", `id=${quote(`IDFM:${lineId}`)}${query ? ` and search(stop_name, ${quote(fold(query))})` : ""}`);
  const groups = new Map();
  for (const r of rows) {
    const key = `${fold(r.stop_name)}|${r.nom_commune}`;
    const g = groups.get(key) ?? { name: r.stop_name, town: r.nom_commune, ids: [] };
    g.ids.push(r.stop_id);
    groups.set(key, g);
  }
  const wanted = fold(query);
  return [...groups.values()].sort((a, b) => Number(fold(b.name) === wanted) - Number(fold(a.name) === wanted));
}

/** PRIM references to try for a stop: the whole stop area first, then each platform. */
export async function stopRefs(stop) {
  const areas = new Set(), platforms = [];
  for (const id of stop.ids) {
    const area = /monomodalStopPlace:(\d+)$/.exec(id);
    const platform = /^IDFM:(\d+)$/.exec(id);
    if (area) areas.add(area[1]);
    else if (platform) platforms.push(platform[1]);
  }
  if (platforms.length) {
    for (const r of await records("arrets", platforms.map((p) => `arrid=${quote(p)}`).join(" or "))) if (r.zdaid) areas.add(r.zdaid);
  }
  return [...[...areas].map((a) => `SP:${a}`), ...platforms];
}

const text = (x) => (Array.isArray(x) ? x[0]?.value : (x?.value ?? x)) || "";

/** One live PRIM call: how many departures, how many with a live time, and which destinations. */
export async function probe(stop, line, key) {
  const res = await fetch(primUrl(stop, line), { headers: { apikey: key }, signal: AbortSignal.timeout(20000) });
  if (res.status === 401 || res.status === 403) throw new Error("PRIM refused the key. Check PRIM_API_KEY.");
  if (res.status === 429) throw new Error("PRIM quota reached. Try again later.");
  if (res.status === 400 || res.status === 404) return { total: 0, live: 0, destinations: [] };
  if (!res.ok) throw new Error(`PRIM: HTTP ${res.status} from ${PRIM_URL}`);
  const visits = (await res.json())?.Siri?.ServiceDelivery?.StopMonitoringDelivery?.[0]?.MonitoredStopVisit ?? [];
  const counts = new Map();
  let live = 0;
  for (const v of visits) {
    const j = v.MonitoredVehicleJourney ?? {}, c = j.MonitoredCall ?? {};
    if (c.ExpectedDepartureTime || c.ExpectedArrivalTime) live++;
    const name = text(j.DestinationName) || text(c.DestinationDisplay) || text(j.DirectionName);
    if (name && fold(name) !== fold(text(c.StopPointName))) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return { total: visits.length, live, destinations: [...counts].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })) };
}
