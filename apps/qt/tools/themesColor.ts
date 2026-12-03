/** CSS colours as Qt reads them, for `themes.ts`. */

const hex2 = (n: number): string =>
  Math.round(Math.max(0, Math.min(255, n)))
    .toString(16)
    .padStart(2, "0");

/** A CSS colour as Qt's `#AARRGGBB` (alpha first), or null when it is no colour this reads. */
export function qtColor(css: string): string | null {
  const value = css.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex !== undefined) {
    if (hex.length === 3 || hex.length === 4) {
      const [r, g, b, a = "f"] = hex.split("");
      return `#${a}${a}${r}${r}${g}${g}${b}${b}`;
    }
    if (hex.length === 6) return `#ff${hex}`;
    if (hex.length === 8) return `#${hex.slice(6)}${hex.slice(0, 6)}`;
    return null;
  }
  const rgb = /^rgba?\(\s*([^)]*)\)$/.exec(value)?.[1];
  if (rgb === undefined) return null;
  const [channels, slashAlpha] = rgb.split("/").map((part) => part.trim());
  const parts = (channels ?? "").split(/[\s,]+/).filter((part) => part.length > 0);
  const alphaText = slashAlpha ?? (parts.length === 4 ? parts[3] : undefined);
  const rgbParts = parts.slice(0, 3);
  if (rgbParts.length !== 3) return null;
  const channel = (text: string): number =>
    text.endsWith("%") ? (Number.parseFloat(text) * 255) / 100 : Number.parseFloat(text);
  const values = rgbParts.map(channel);
  if (values.some((n) => Number.isNaN(n))) return null;
  let alpha = 1;
  if (alphaText !== undefined)
    alpha = alphaText.endsWith("%") ? Number.parseFloat(alphaText) / 100 : Number.parseFloat(alphaText);
  if (Number.isNaN(alpha)) return null;
  return `#${hex2(alpha * 255)}${values.map(hex2).join("")}`;
}
