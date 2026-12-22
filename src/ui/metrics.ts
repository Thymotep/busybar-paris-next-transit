/** Advance width of each printable ASCII character in the `small` font, from code 32. Checked against busy-lib in the tests. */
const SMALL_ADVANCE = "22464552334423234344444444234444555555555245465555554546444333444444443442342644443434464444245";

/** Width in pixels of ASCII text in the `small` font. */
export function smallWidth(text: string): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) w += Number(SMALL_ADVANCE[text.charCodeAt(i) - 32] ?? 4);
  return w;
}
