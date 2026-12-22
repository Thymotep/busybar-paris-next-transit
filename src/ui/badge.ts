/** Line badges as pixel art, in the XPM2 format the display API draws. */

export type Mode = "metro" | "rer" | "bus" | "tram" | "train";

/** Glyphs as one hex digit per row, the high bit on the left. 4x7 for the large badge, 3x5 for the small one. */
const LARGE: Record<string, string> = {
  "0": "6999996", "1": "2622227", "2": "691248f", "3": "6916196", "4": "26aaf22", "5": "f8e1196", "6": "688e996",
  "7": "f112244", "8": "6996996", "9": "6997116", A: "699f999", B: "e99e99e", C: "6988896", D: "e99999e", E: "f88e88f",
  F: "f88e888", G: "698b996", H: "999f999", I: "7222227", J: "1111196", K: "99aca99", L: "888888f", M: "9ff9999",
  N: "9ddbb99", O: "6999996", P: "e99e888", Q: "69999b7", R: "e99ea99", S: "788611e", T: "7222222", U: "9999996",
  V: "9999966", W: "9999ff9", X: "9966699", Y: "5552222", Z: "f12488f",
};
const TINY: Record<string, string> = {
  "0": "75557", "1": "26227", "2": "71747", "3": "71717", "4": "55711", "5": "74717", "6": "74757", "7": "71122",
  "8": "75757", "9": "75717", A: "25755", B: "65656", C: "34443", D: "65556", E: "74647", F: "74644", G: "34553",
  H: "55755", I: "72227", J: "11152", K: "55655", L: "44447", M: "57755", N: "65555", O: "25552", P: "65644",
  Q: "25573", R: "65655", S: "34216", T: "72222", U: "55557", V: "55552", W: "55775", X: "55255", Y: "55222", Z: "71247",
};

export interface Badge {
  readonly xpm: string;
  readonly width: number;
}

/** Pixel rows of the label, with empty side columns trimmed off each glyph. */
function labelRows(label: string, large: boolean): string[] {
  const font = large ? LARGE : TINY;
  const cell = large ? 4 : 3;
  const rows: string[] = [];
  for (let r = 0; r < (large ? 7 : 5); r++) rows.push("");
  for (const ch of label.toUpperCase()) {
    const glyph = font[ch];
    if (!glyph) continue;
    let union = 0;
    for (const hex of glyph) union |= parseInt(hex, 16);
    let left = cell - 1;
    while (!(union >> left)) left--;
    let right = 0;
    while (!((union >> right) & 1)) right++;
    for (let r = 0; r < rows.length; r++) {
      if (rows[r]) rows[r] += ".";
      const bits = parseInt(glyph[r], 16);
      for (let b = left; b >= right; b--) rows[r] += (bits >> b) & 1 ? "W" : ".";
    }
  }
  return rows;
}

/** Pixels cut from each corner, row by row from the edge. */
function corners(mode: Mode, large: boolean): readonly number[] {
  if (mode === "metro") return large ? [4, 2, 1, 1] : [2, 1];
  if (mode === "rer" || mode === "train") return [1];
  return [];
}

export function makeBadge(mode: Mode, label: string, background: string, text: string, large: boolean): Badge {
  const rows = labelRows(label, large);
  const inner = rows[0].length;
  const height = large ? 13 : 7;
  const pad = large ? 2 : mode === "metro" ? 2 : 1;
  // The large metro badge is a true circle and the large RER badge a square, unless the label needs more room.
  let width = Math.max(inner + 2 * pad, large ? 13 : 7);
  if (large && inner + 4 > 13) width = inner + 4;
  const cut = corners(mode, large);
  const left = Math.floor((width - inner) / 2);
  const top = (height - rows.length) / 2;
  const lines: string[] = [];
  for (let y = 0; y < height; y++) {
    const c = cut[Math.min(y, height - 1 - y)] ?? 0;
    // Trams carry two stripes in the line color around the label, as on the official signs.
    const stripe = mode === "tram" && large && (y === 2 || y === height - 3);
    let line = "";
    for (let x = 0; x < width; x++) {
      const inShape = x >= c && x < width - c;
      const ink = rows[y - top]?.[x - left] === "W";
      line += !inShape || stripe ? "." : ink ? "W" : "#";
    }
    lines.push(line);
  }
  return {
    width,
    xpm: `! XPM2\n${width} ${height} 3 1\n. c none\n# c ${background}\nW c ${text}\n${lines.join("\n")}`,
  };
}

/** Small one-color sprite from rows of "#" and ".". */
export function sprite(rows: readonly string[], color: string): string {
  return `! XPM2\n${rows[0].length} ${rows.length} 2 1\n. c none\n# c ${color}\n${rows.join("\n")}`;
}
