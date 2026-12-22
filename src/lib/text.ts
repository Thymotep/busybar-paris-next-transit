/** Text helpers. The device fonts are ASCII only and the runtime has no String.prototype.normalize. */

const ACCENTS: Record<string, string> = {};
for (const group of [
  "aàáâãäå", "AÀÁÂÃÄÅ", "cç", "CÇ", "eèéêë", "EÈÉÊË", "iìíîï", "IÌÍÎÏ",
  "nñ", "NÑ", "oòóôõö", "OÒÓÔÕÖ", "uùúûü", "UÙÚÛÜ", "yýÿ", "YÝŸ", "'’‘", "-–—‑", "\"«»“”", " \u00a0\u202f",
]) {
  for (let i = 1; i < group.length; i++) ACCENTS[group[i]] = group[0];
}
ACCENTS["œ"] = "oe";
ACCENTS["Œ"] = "OE";
ACCENTS["æ"] = "ae";
ACCENTS["Æ"] = "AE";

/** Printable ASCII version of a label: accents stripped, markup such as "<TRAMWAY>" removed. */
export function ascii(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const code = text.charCodeAt(i);
    if (code >= 32 && code < 127) out += c;
    else out += ACCENTS[c] ?? "";
  }
  return out.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").replace(/[\s-]+$/, "").trim();
}

/** Comparison form: lowercase words only, so "Saint-Rémy" and "saint remy" match. */
export function fold(text: string): string {
  return ascii(text).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const SHORTER: ReadonlyArray<readonly [RegExp, string]> = [
  [/^Aeroport Charles de Gaulle.*$/, "CDG"],
  [/\s*\(.*\)$/, ""],
  [/^Aeroport d'/, ""],
  [/\bSaint\b/g, "St"],
  [/\bSainte\b/g, "Ste"],
  [/\bMairie\b/g, "M."],
  [/\bGare\b/g, "G."],
  [/\bPorte\b/g, "Pte"],
  [/\bPlace\b/g, "Pl."],
  [/\bChateau\b/g, "Ch."],
  [/\bHopital\b/g, "Hop."],
  [/ (de la|de l'|de|du|des) /g, " "],
  [/ - .*$/, ""],
];

/** Abbreviates step by step until the text fits. `fits` is false when it still has to scroll. */
export function shorten(
  text: string,
  maxWidth: number,
  width: (text: string) => number,
): { text: string; fits: boolean } {
  let out = ascii(text);
  for (const [pattern, replacement] of SHORTER) {
    if (width(out) <= maxWidth) return { text: out, fits: true };
    const next = out.replace(pattern, replacement).trim();
    if (next) out = next;
  }
  return { text: out, fits: width(out) <= maxWidth };
}
