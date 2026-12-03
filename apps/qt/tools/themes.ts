/**
 * Writes `qml/ThemeData.qml` (a QML singleton that `Theme.qml` reads): every theme of the web app
 * (`apps/ui/src/theme/themes.ts`), each as its tokens from the web
 * app's own stylesheet (`apps/ui/src/styles/themes.css`, where the palette themes are written too), so the desktop app
 * draws with the same colours as the web app and follows any change to them when this is run again.
 *
 *   bun apps/qt/tools/themes.ts
 *
 * A token that names another (`var(--x)`) takes its value; CSS colours (`#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`/`rgba()`
 * in either syntax) become Qt's `#AARRGGBB`; other values (sizes, `color-scheme`, mixes Qt cannot read) are left out.
 */
import { THEMES } from "../../ui/src/theme/themes";
import { qtColor } from "./themesColor";

const sheet = await Bun.file(new URL("../../ui/src/styles/themes.css", import.meta.url)).text();

/** A theme's block as token → raw value; null when the sheet has none. */
function blockOf(id: string): Map<string, string> | null {
  const found = new RegExp(`\\[data-theme="${id}"\\]\\s*\\{([^}]*)\\}`).exec(sheet);
  if (found === null) return null;
  const tokens = new Map<string, string>();
  const body = (found[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const part of body.split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    tokens.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return tokens;
}

function resolve(tokens: Map<string, string>, value: string, depth = 0): string {
  const named = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)$/.exec(value);
  if (named === null || depth > 8) return value;
  const next = tokens.get(named[1] as string) ?? named[2];
  return next === undefined ? value : resolve(tokens, next, depth + 1);
}

const themes: Record<string, { name: string; mode: string; colors: Record<string, string> }> = {};
const missing: string[] = [];
for (const theme of THEMES) {
  const tokens = blockOf(theme.id);
  if (tokens === null) {
    missing.push(theme.id);
    continue;
  }
  const colors: Record<string, string> = {};
  for (const [name, raw] of tokens) {
    if (!name.startsWith("--")) continue;
    const color = qtColor(resolve(tokens, raw));
    if (color !== null) colors[name.slice(2)] = color;
  }
  themes[theme.id] = { name: theme.name, mode: theme.mode, colors };
}
if (missing.length > 0) throw new Error(`themes.css has no block for: ${missing.join(", ")}`);

const out = new URL("../qml/ThemeData.qml", import.meta.url);
await Bun.write(
  out,
  `// Written by apps/qt/tools/themes.ts from the web app's themes.css: do not edit, run it again.\npragma Singleton\nimport QtQuick\n\nQtObject {\n    readonly property var themes: (${JSON.stringify(themes, null, 1)})\n}\n`,
);
console.log(`ThemeData.qml: ${Object.keys(themes).length} themes.`);
