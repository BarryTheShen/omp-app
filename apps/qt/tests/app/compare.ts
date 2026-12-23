import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Item } from "./desktop";

/**
 * Holds the desktop app's screens against the web app's: `bun compare.ts <web folder> <desktop folder> [screen]`, the JSON
 * files that `../web/places.spec.ts` and `places.test.ts` wrote. For each screen: words of one that the other lacks, and
 * words that stand elsewhere, in another size, weight or colour.
 */
interface WebWords {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly px: number;
  readonly weight: number;
  readonly color: string;
}
interface Words {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly px: number;
  readonly color: string;
}

const DIALOG = /Palette|SettingsSheet|Dialog/;
/** A place this far off, in px, is another place. */
const OFF = 3;
const plain = (text: string): string => text.replaceAll(/\s+/g, " ").trim();
/** Clock times, ports and temporary folders differ from run to run, and the first chat has a name of its own here. */
const same = (text: string): string =>
  plain(text)
    .replace(/^The first chat$/, "hello")
    .replaceAll(/\b\d{1,2}:\d{2}(?::\d{2})?(?: ?[AP]M)?\b/g, "0:00")
    .replaceAll(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}\b/g, "Jan 1")
    .replaceAll(/omp-app (?:dev|[\d.]+)(?: · desktop [\d.]+)?/g, "omp-app")
    .replaceAll(/(?:127\.0\.0\.1|desk\.test|localhost):\d+/g, "server")
    .replaceAll(/(?:\/tmp|…)\/[\w./-]+/g, "folder");
const rgb = (color: string): number[] => {
  const hex = /^#(?:([0-9a-f]{2}))?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (hex !== null) return hex.slice(2, 5).map((part) => Number.parseInt(part, 16));
  return (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
};
const apart = (a: string, b: string): number =>
  Math.max(...rgb(a).map((value, at) => Math.abs(value - (rgb(b)[at] ?? 0))));

const web = (file: string): Words[] =>
  (JSON.parse(readFileSync(file, "utf8")) as WebWords[]).filter((one) => one.text !== undefined);
const desktop = (file: string): Words[] => {
  const items = JSON.parse(readFileSync(file, "utf8")) as Item[];
  // What a popup hides is not seen.
  const popups = items.filter((item) => item.kind === "PopupItem");
  const hidden = (item: Item): boolean =>
    popups.some(
      (popup) =>
        popup.turn > item.turn &&
        // A dialog dims all under it, which the web's file leaves out as well.
        (DIALOG.test(popup.id ?? "") || covers(popup, item)),
    );
  const covers = (popup: Item, item: Item): boolean =>
    item.x + item.w / 2 > popup.x &&
    item.x + item.w / 2 < popup.x + popup.w &&
    item.y + item.h / 2 > popup.y &&
    item.y + item.h / 2 < popup.y + popup.h;
  return (
    items
      // A field's hint is no text of the web page's, and the other server's name stands in this app only.
      .filter(
        (item) =>
          item.drawn !== undefined &&
          item.kind !== "PlaceholderText" &&
          plain(item.text ?? "") !== "",
      )
      .filter((item) => !hidden(item) && !/^desk\.test|^· Connected$/.test(item.text ?? ""))
      .map((item) => ({
        ...(item.drawn as Words),
        text: plain(item.text ?? ""),
        px: item.px ?? 0,
        color: item.color ?? "",
      }))
  );
};

/** The chat list is compared on these screens; on the others it only repeats what was said there. */
const WITH_LIST = /^(?:the-chat|a-new-chat|first-screen|Dashboard)/;
const LIST_W = 242;

const [webFolder = "", desktopFolder = "", only = ""] = process.argv.slice(2);
let all = 0;
for (const name of readdirSync(webFolder)
  .filter((file) => file.includes(only))
  .sort()) {
  let shown: Words[];
  try {
    shown = desktop(join(desktopFolder, name));
  } catch {
    console.log(`## ${name.replace(".json", "")}\nnot there\n`);
    continue;
  }
  let wanted = web(join(webFolder, name));
  if (!WITH_LIST.test(name)) {
    shown = shown.filter((one) => one.x > LIST_W);
    wanted = wanted.filter((one) => one.x > LIST_W);
  }
  const left = new Set(shown);
  const out: string[] = [];
  const at = (one: Words): string => `${Math.round(one.x)},${Math.round(one.y)}`;
  const missing: Words[] = [];
  for (const one of wanted) {
    const near = [...left]
      .filter((other) => same(other.text) === same(one.text))
      .sort(
        (a, b) => Math.hypot(a.x - one.x, a.y - one.y) - Math.hypot(b.x - one.x, b.y - one.y),
      )[0];
    if (near === undefined) {
      missing.push(one);
      continue;
    }
    left.delete(near);
    const middle = (each: Words): number => each.y + each.h / 2;
    const moved = [
      Math.abs(near.x - one.x) > OFF ? `x ${Math.round(near.x - one.x)}` : "",
      Math.abs(middle(near) - middle(one)) > OFF
        ? `y ${Math.round(middle(near) - middle(one))}`
        : "",
      near.px !== 0 && Math.abs(near.px - one.px) > 0.6 ? `size ${near.px} for ${one.px}` : "",
      near.color !== "" && apart(near.color, one.color) > 24
        ? `colour ${near.color} for ${one.color}`
        : "",
    ].filter((part) => part !== "");
    if (moved.length > 0)
      out.push(
        `  differs  ${JSON.stringify(one.text.slice(0, 60))} at ${at(one)}: ${moved.join(", ")}`,
      );
  }
  // One app may draw in one piece what the other draws in several.
  const whole = (words: readonly Words[]): string => words.map((one) => same(one.text)).join(" ");
  const theirs = whole(shown);
  const ours = whole(wanted);
  for (const one of missing)
    if (!theirs.includes(same(one.text)))
      out.push(`  missing  ${JSON.stringify(one.text.slice(0, 80))} at ${at(one)}`);
  for (const one of left)
    if (!ours.includes(same(one.text)))
      out.push(`  extra    ${JSON.stringify(one.text.slice(0, 80))} at ${at(one)}`);
  all += out.length;
  console.log(`## ${name.replace(".json", "")}: ${out.length} of ${wanted.length}`);
  for (const line of out) console.log(line);
  console.log("");
}
console.log(`${all} differences`);
