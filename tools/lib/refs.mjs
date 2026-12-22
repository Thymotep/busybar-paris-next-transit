/** PRIM identifiers and URLs. The trailing colons are part of the identifiers. */
export const PRIM_URL = "https://prim.iledefrance-mobilites.fr/marketplace/stop-monitoring";

/** Accepts a full reference, "SP:123" for a stop area, or a bare stop point number. */
export function stopRef(id) {
  const s = String(id).trim();
  if (s.startsWith("STIF:")) return s.endsWith(":") ? s : `${s}:`;
  const area = /^SP:(\d+):?$/i.exec(s);
  return area ? `STIF:StopArea:SP:${area[1]}:` : `STIF:StopPoint:Q:${s}:`;
}

/** Accepts a full reference or a bare id such as "C01384". */
export function lineRef(id) {
  const s = String(id).trim();
  if (s.startsWith("STIF:")) return s.endsWith(":") ? s : `${s}:`;
  return `STIF:Line::${s}:`;
}

export function primUrl(stop, line) {
  return `${PRIM_URL}?MonitoringRef=${encodeURIComponent(stop)}&LineRef=${encodeURIComponent(line)}`;
}
