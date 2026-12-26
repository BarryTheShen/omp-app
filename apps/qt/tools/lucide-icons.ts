// The web app's icons (lucide, as `apps/ui` draws them) as SVG files for the Qt app: `qml/icons/<name>.svg`, drawn by
// `Icon.qml`, which colours them from the theme. Made from the web app's own lucide-react, so the shapes are the web's;
// run again after lucide-react changes: `bun tools/lucide-icons.ts` (needs `bun install` in the repository's root).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The icons the Qt app draws (`.data/docs/native-desktop/ICONS-MAP.md`), by lucide's file name. */
export const ICONS = [
  "arrow-down",
  "arrow-left",
  "arrow-up",
  "at-sign",
  "bell",
  "bot",
  "brain",
  "bug",
  "check",
  "chevron-down",
  "chevron-left",
  "chevron-right",
  "chevrons-up-down",
  "circle",
  "circle-check",
  "circle-dashed",
  "circle-dot",
  "circle-minus",
  "clock",
  "copy",
  "corner-down-left",
  "ellipsis",
  "external-link",
  "eye",
  "eye-off",
  "file",
  "file-plus",
  "file-text",
  "folder",
  "folder-open",
  "folder-plus",
  "folder-tree",
  "globe",
  "gauge",
  "hammer",
  "key-round",
  "layers",
  "link-2",
  "list-checks",
  "list-filter",
  "map",
  "message-circle-question-mark",
  "messages-square",
  "mic",
  "monitor-cog",
  "network",
  "newspaper",
  "panel-top",
  "paperclip",
  "pencil",
  "pin",
  "plus",
  "rotate-ccw",
  "search",
  "send",
  "target",
  "upload",
  "settings",
  "sparkles",
  "square",
  "star",
  "tag",
  "x",
  "panel-left-close",
  "panel-left-open",
  "app-window",
  "pin-off",
  "keyboard",
  "sun",
  "moon",
  "monitor",
  "pause",
  "play",
  "square-pen",
  "triangle-exclamation-point",
  "pencil-line",
  "circle-stop",
  "list-plus",
  "trash",
  "power",
  "calendar-clock",
  "square-terminal",
  "message-square",
  "grip-vertical",
  "square-slash",
  "puzzle",
  "download",
  "replace",
] as const;

/** Icons the web also draws filled (`fill-current`): a starred model's star, Stop's square. Written as `<name>-filled.svg`. */
export const FILLED = ["star", "pin", "square"] as const;

/** The side panel's ×, this app's own: it fills its box where lucide's fills half of it. */
const PANEL_CLOSE = "panel-close";
const PANEL_CLOSE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 28 28" fill="#000000">
  <path d="M2.1 27.3L0 25.2L11.55 13.65L0 2.1L2.1 0L13.65 11.55L25.2 0L27.3 2.1L15.75 13.65L27.3 25.2L25.2 27.3L13.65 15.75L2.1 27.3Z"/>
</svg>
`;

/** Every file this writes, by name: each icon, the filled ones, and the side panel's ×. */
export const FILES: readonly string[] = [
  ...ICONS,
  ...FILLED.map((name) => `${name}-filled`),
  PANEL_CLOSE,
];

type IconNode = readonly (readonly [string, Readonly<Record<string, string | number>>])[];

/** One icon as lucide draws it: 24 by 24, stroked 2 wide with round ends, in black (`Icon.qml` colours it); `filled`, its
 * shapes filled as well. */
export function svgOf(node: IconNode, filled = false): string {
  const parts = node.map(([tag, attributes]) => {
    const said = Object.entries(attributes)
      .filter(([name]) => name !== "key")
      .map(([name, value]) => `${name}="${String(value)}"`)
      .join(" ");
    return `  <${tag} ${said}/>`;
  });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="${filled ? "#000000" : "none"}" stroke="#000000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">`,
    ...parts,
    "</svg>",
    "",
  ].join("\n");
}

/** The web app's lucide-react icon modules. */
export const LUCIDE = join(import.meta.dir, "../../ui/node_modules/lucide-react/dist/esm/icons");
export const OUT = join(import.meta.dir, "../qml/icons");

export async function nodeOf(name: string): Promise<IconNode> {
  const icon = (await import(join(LUCIDE, `${name}.mjs`))) as { __iconData: { node: IconNode } };
  return icon.__iconData.node;
}

/** What `<file>.svg` holds: lucide's icon, its filled variant for a `-filled` name, or the side panel's ×. */
export async function svgFor(file: string): Promise<string> {
  if (file === PANEL_CLOSE) return PANEL_CLOSE_SVG;
  const filled = file.endsWith("-filled");
  return svgOf(await nodeOf(filled ? file.slice(0, -"-filled".length) : file), filled);
}

if (import.meta.main) {
  for (const file of FILES) writeFileSync(join(OUT, `${file}.svg`), await svgFor(file));
  // build.rs lists them too: say which are missing there.
  const build = readFileSync(join(import.meta.dir, "../build.rs"), "utf8");
  const missing = FILES.filter((file) => !build.includes(`qml/icons/${file}.svg`));
  console.log(
    `${FILES.length} icons written; not in build.rs: ${missing.length === 0 ? "none" : missing.join(", ")}`,
  );
}
