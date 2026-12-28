import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NAME } from "./called";
import type { Item, Rect } from "./desktop";
import { HELD, KEPT, OWN, ROOM } from "./kept-apart";

/**
 * Holds the desktop app's screens against the web app's: `bun compare.ts <web folder> <desktop folder> [part of a screen's
 * name] [--boxes] [--count=<file>]`, the JSON files that `../web/places.spec.ts` and `places*.test.ts` wrote. For each
 * screen: words, icons and named controls of one that the other lacks, and those that stand elsewhere or look different.
 * What is meant to differ is in `kept-apart.ts`, each with its reason. `--boxes` holds fills and frames too.
 */
interface Seen extends Rect {
  readonly out?: boolean;
  readonly opacity?: number;
  readonly color?: string;
  readonly px?: number;
  readonly weight?: number;
  readonly link?: boolean;
}
interface Web extends Seen {
  readonly text?: string;
  /** Which paragraph a piece of text is of (`block`). */
  readonly of?: number;
  readonly whole?: string;
  readonly block?: number;
  readonly field?: string;
  readonly hint?: boolean;
  readonly control?: string;
  readonly icon?: string;
  readonly box?: boolean;
  readonly fill?: string;
  readonly line?: string;
  readonly sides?: string;
  readonly kind?: string;
  readonly radius?: number | string;
}
interface Thing extends Seen {
  readonly says: string;
  readonly kind?: string | undefined;
  readonly of?: number | undefined;
}

const DIALOG = /Palette|Sheet|Dialog|Alert|McpEditor/;
/** A place this far off, in px, is another place. */
const OFF = 3;
/** Lines of 18.2 px stand on whole pixels in the app: by the end of a long page that is this much. */
const DRIFT = 8;
let anyNumber = false;
const plain = (text: string): string => text.replaceAll(/\s+/g, " ").trim();
/** What differs from run to run, or because the two servers are two: times, ports, folders, versions, ids. */
const same = (text: string): string => (anyNumber ? plainer(text).replaceAll(/\d+(?:[.,]\d+)*/g, "0") : plainer(text));
const plainer = (text: string): string =>
  plain(text)
    .replaceAll(/\b\d{1,2}:\d{2}(?::\d{2})?(?: ?[AP]M)?\b/g, "0:00")
    .replaceAll(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:[a-z]*day)?\b/g, "Mon")
    .replaceAll(
      /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}\b/g,
      "Jan 1",
    )
    .replaceAll(/\b(?:now|\d+ ?(?:ms|s|m|h|sec|min)(?: ago)?)\b/g, "now")
    .replaceAll(new RegExp(`${NAME} (?:dev|[\\d.]+)(?: · desktop [\\d.]+)?`, "g"), NAME)
    .replace(/^(The newest release could not be looked up): .*$/, "$1")
    .replace(new RegExp(`^This server runs (?:${NAME}|a development build).*$`), `This server runs ${NAME}`)
    .replaceAll(/(?:127\.0\.0\.1|desk\.test|localhost):\d+/g, "server")
    .replaceAll(/(?:\/tmp|…|\/work|\/repo)\/[\w./-]+/g, "folder")
    .replaceAll(/\bthread [a-z0-9]{6,}\b/gi, "thread id")
    .replaceAll(/\bm[a-z0-9]{13}\b/g, "id");
/** How fast each app was, and what each server has counted, are their own: any number is as good as another. */
const NUMBERS = /^(?:Dashboard-tab-(?:Speed|Statistics)|Usage)|Usage-panel$/;
const rgb = (color: string): number[] => {
  const hex = /^#(?:([0-9a-f]{2}))?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (hex !== null) return hex.slice(2, 5).map((part) => Number.parseInt(part, 16));
  return (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
};
const apart = (a: string, b: string): number =>
  Math.max(...rgb(a).map((value, at) => Math.abs(value - (rgb(b)[at] ?? 0))));
const seeThrough = (color: string): number =>
  /^#[0-9a-f]{8}$/i.test(color) ? Number.parseInt(color.slice(1, 3), 16) / 255 : 1;

/** An icon's older names in the web's icon set. */
const ICONS: Readonly<Record<string, string>> = {
  "sidebar-close": "panel-left-close",
  "sidebar-open": "panel-left-open",
  stars: "sparkles",
  "more-horizontal": "ellipsis",
  "layers-3": "layers",
  "message-circle-question": "message-circle-question-mark",
  "trash-2": "trash",
  "send-horizonal": "send-horizontal",
  "pen-square": "square-pen",
  "slash-square": "square-slash",
  "triangle-alert": "triangle-exclamation-point",
  // An open part's is the folded one's, turned.
  "chevron-down": "chevron",
  "chevron-right": "chevron",
};
/** A filled icon is told as its outline on the web. */
const iconName = (icon: string): string => {
  const name = icon.replace(/-filled$/, "");
  return ICONS[name] ?? name;
};

interface Screen {
  readonly words: Thing[];
  readonly icons: Thing[];
  readonly controls: Thing[];
  readonly boxes: Web[];
}

function web(file: string, theirs: ReadonlySet<string>): Screen {
  const all = JSON.parse(readFileSync(file, "utf8")) as Web[];
  // A paragraph of several pieces that the desktop app draws as one is held as one.
  const joined = new Set<number>();
  const words: Thing[] = [];
  for (const one of all)
    if (one.whole !== undefined && one.block !== undefined && theirs.has(same(one.whole))) {
      joined.add(one.block);
      words.push({ ...one, says: one.whole });
    }
  for (const one of all) {
    if (one.text !== undefined && (one.of === undefined || !joined.has(one.of)))
      words.push({ ...one, says: one.text });
    if (one.field !== undefined) words.push({ ...one, says: one.field, w: 0 });
  }
  return {
    words,
    icons: all.flatMap((one) => (one.icon ? [{ ...one, says: iconName(one.icon) }] : [])),
    controls: all.flatMap((one) => (one.control ? [{ ...one, says: one.control }] : [])),
    boxes: all.filter((one) => one.box === true),
  };
}

function desktop(file: string): Screen {
  const items = JSON.parse(readFileSync(file, "utf8")) as Item[];
  const popups = items.filter((item) => item.kind === "PopupItem");
  const covers = (popup: Item, item: Item): boolean =>
    item.x + item.w / 2 > popup.x &&
    item.x + item.w / 2 < popup.x + popup.w &&
    item.y + item.h / 2 > popup.y &&
    item.y + item.h / 2 < popup.y + popup.h;
  // What a popup lies over is not seen; a dialog dims all under it, which the web's file leaves out as well.
  const seen = items.filter(
    (item) =>
      !popups.some(
        (popup) => popup.turn > item.turn && (DIALOG.test(popup.id ?? "") || covers(popup, item)),
      ),
  );
  const field = (item: Item): boolean =>
    item.kind === "PlaceholderText" || (item.drawn !== undefined && /Text(?:Field|Area|Input|Edit)|Field|Area|Box$/.test(item.kind));
  return {
    words: seen
      .filter((item) => item.icon === undefined && item.box !== true)
      .filter((item) => (item.drawn !== undefined || item.kind === "PlaceholderText") && plain(item.text ?? "") !== "")
      .map((item) => ({
        ...item,
        ...(item.drawn ?? {}),
        ...(field(item) ? { w: 0 } : {}),
        says: plain(item.text ?? ""),
      })),
    icons: seen.flatMap((item) => (item.icon ? [{ ...item, says: iconName(item.icon) }] : [])),
    controls: seen.flatMap((item) =>
      [item.name, item.text].flatMap((says) => (says ? [{ ...item, says }] : [])),
    ),
    boxes: seen.filter((item) => item.box === true),
  };
}

const args = process.argv.slice(2);
const middle = (each: Rect): number => each.y + each.h / 2;
/** How far to the side one stands from the other: by its left edge, its middle or its right edge, the nearest. */
const aside = (a: Rect, b: Rect): number =>
  [a.x - b.x, a.x + a.w / 2 - b.x - b.w / 2, a.x + a.w - b.x - b.w].sort(
    (one, other) => Math.abs(one) - Math.abs(other),
  )[0] ?? 0;
const at = (one: Rect): string => `${Math.round(one.x)},${Math.round(one.y)}`;

/** Each of `ours` with the nearest of `theirs` that says the same, the nearest pairs first. */
function pairs(ours: readonly Thing[], theirs: readonly Thing[]): Map<Thing, Thing> {
  const by = new Map<string, Thing[]>();
  for (const one of theirs) {
    const key = same(one.says);
    by.set(key, [...(by.get(key) ?? []), one]);
  }
  const all = ours.flatMap((one) =>
    (by.get(same(one.says)) ?? []).map((other) => ({
      one,
      other,
      far: Math.hypot(aside(other, one), middle(other) - middle(one)) + (one.out === other.out ? 0 : 50),
    })),
  );
  const made = new Map<Thing, Thing>();
  const taken = new Set<Thing>();
  for (const { one, other } of all.sort((a, b) => a.far - b.far)) {
    if (made.has(one) || taken.has(other)) continue;
    made.set(one, other);
    taken.add(other);
  }
  return made;
}

/** Down each column, where the shift changes: what stands above that line has another height. */
function walk(ours: readonly Thing[], theirs: readonly Thing[]): void {
  const found = [...pairs(ours, theirs)].sort(([a], [b]) => a.y - b.y || a.x - b.x);
  const columns = new Map<string, number>();
  for (const [one, other] of found) {
    const column = one.x < 242 ? "list" : one.x > 1225 ? "panel" : "middle";
    const off = Math.round((middle(other) - middle(one)) * 2) / 2;
    if (Math.abs(off - (columns.get(column) ?? 0)) < 0.9) continue;
    columns.set(column, off);
    console.log(`  walk ${column} at ${at(one)}: y ${off}  ${JSON.stringify(one.says.slice(0, 50))}`);
  }
}

/** What the windows are drawn on: a fill this near it is not seen. */
const GROUND = args.includes("--light") ? [255, 255, 255] : [15, 15, 18];
const seen = (color: string): number[] => {
  const through = seeThrough(color);
  return rgb(color).map((value, at) => value * through + (GROUND[at] ?? 0) * (1 - through));
};
const unlike = (a: string, b: string): number => {
  const [one, other] = [a === "" ? GROUND : seen(a), b === "" ? GROUND : seen(b)];
  return Math.max(...one.map((value, at) => Math.abs(value - (other[at] ?? 0))));
};
/** The boxes a screen shows, each side of a web box that has a line alone as a line of its own, as the app draws it. */
function frames(boxes: readonly Web[]): Web[] {
  return boxes.flatMap((one) => {
    // A small square with a line at two sides, turned, is a chevron.
    if (one.sides === "RightBottom" || (one.w === 6 && one.h === 6 && one.radius === 0)) return [];
    // Qt tells black for a frame that is not drawn.
    const line = one.line === "#ff000000" ? "" : (one.line ?? "");
    const fill = one.fill !== undefined && one.fill !== "" && !(SURFACES.has(one.fill) && one.w * one.h > 600) && (unlike(one.fill, "") > 8 || Math.min(one.w, one.h) <= 1.5) ? one.fill : "";
    const some = (one.sides ?? "") !== "" && one.sides !== "TopRightBottomLeft";
    const parts: Web[] = [];
    if (some && line !== "") {
      const side = (name: string, at: Partial<Rect>): void => {
        if (one.sides?.includes(name) === true) parts.push({ ...one, ...at, fill: line, line: "" });
      };
      side("Top", { h: 1 });
      side("Bottom", { y: one.y + one.h - 1, h: 1 });
      side("Left", { w: 1 });
      side("Right", { x: one.x + one.w - 1, w: 1 });
    }
    if (fill !== "" || (line !== "" && !some)) parts.push({ ...one, fill, line: some ? "" : line });
    return parts;
  });
}
/** The light theme's page and panel: one on another shows nothing. */
const SURFACES = new Set(["#fffbfbfa", "#ffefefec"]);
/** A box may stand a little further off than words: what is told of the words holds its place. */
const BOX_OFF = 5;
/** Frames, fills and lines: those only one of the two has, and those drawn otherwise. */
function boxesApart(web: readonly Web[], app: readonly Web[]): string[] {
  const [ours, theirs] = [frames(web), frames(app)];
  const near = (a: Rect, b: Rect): boolean =>
    Math.abs(a.x - b.x) <= BOX_OFF && Math.abs(a.y - b.y) <= BOX_OFF && Math.abs(a.w - b.w) <= 2 * BOX_OFF && Math.abs(a.h - b.h) <= 2 * BOX_OFF;
  const size = (one: Rect): string => `box ${Math.round(one.w)}×${Math.round(one.h)} at ${at(one)}`;
  const looks = (one: Web): string => [one.fill || "no fill", one.line ? `line ${one.line}` : ""].join(" ").trim();
  const round = (one: Web): number => Math.min(Number(one.radius ?? 0), one.w / 2, one.h / 2);
  const out = new Set<string>();
  for (const one of ours.filter((each) => each.out !== true)) {
    const there = theirs.filter((other) => near(one, other));
    if (there.length === 0) {
      out.add(`  missing  ${size(one)} ${looks(one)}`);
      continue;
    }
    const best = (what: "fill" | "line"): string =>
      there.map((other) => other[what] ?? "").sort((a, b) => unlike(a, one[what] ?? "") - unlike(b, one[what] ?? ""))[0] ?? "";
    const told = [
      unlike(best("fill"), one.fill ?? "") > 12 ? `fill ${best("fill") || "none"} for ${one.fill || "none"}` : "",
      unlike(best("line"), one.line ?? "") > 16 ? `line ${best("line") || "none"} for ${one.line || "none"}` : "",
      one.w > 4 && one.h > 4 && !there.some((other) => Math.abs(round(other) - round(one)) <= 2.5)
        ? `corners ${round(there[0] ?? one)} for ${round(one)}`
        : "",
    ].filter((part) => part !== "");
    if (told.length > 0) out.add(`  differs  ${size(one)}: ${told.join(", ")}`);
  }
  // A line of the app's may be an element of 1 px on the web, which is not told there.
  for (const one of theirs)
    if (one.out !== true && one.w > 1.5 && one.h > 1.5 && !ours.some((other) => near(one, other))) out.add(`  extra    ${size(one)} ${looks(one)}`);
  return [...out];
}

/** The chat list is compared on these screens; on the others it only repeats what was said there. */
const WITH_LIST = /^(?:the-chat|a-new-chat|first-screen|An-empty|A-chat-s|A-chat-being|A-pinned|Chats-|omp-at|A-paused)/;
/** These are held whole, with what is scrolled out of sight. */
const WHOLE = /^(?:Settings|Dashboard|.*panel|A-thread|A-long-thread|A-new-thread|A-file|A-code|Reply|The-keys|Dialog)/;
const LIST_W = 242;

const flags = args.filter((one) => one.startsWith("--"));
const [webFolder = "", desktopFolder = "", only = ""] = args.filter((one) => !one.startsWith("--"));
const counts: Record<string, number> = {};
let kept = 0;
for (const name of readdirSync(webFolder)
  .filter((file) => file.includes(only))
  .sort()) {
  const title = name.replace(".json", "");
  anyNumber = NUMBERS.test(title);
  let shown: Screen;
  try {
    shown = desktop(join(desktopFolder, name));
  } catch {
    console.log(`## ${title}\nnot there\n`);
    counts[title] = -1;
    continue;
  }
  let wanted = web(join(webFolder, name), new Set(shown.words.map((one) => same(one.says))));
  for (const room of ROOM.filter((each) => each.on.test(title))) {
    const from = wanted.words.find((one) => room.from.test(one.says));
    if (from === undefined) continue;
    const lower = <T extends Rect>(all: readonly T[]): T[] =>
      all.map((one) =>
        one.x > (room.right ?? LIST_W) &&
        one.y > from.y + room.by - 6 &&
        (room.end === undefined || (one.x < room.end[0] && one.y < room.end[1]))
          ? { ...one, y: one.y - room.by }
          : one,
      );
    shown = {
      words: lower(shown.words),
      icons: lower(shown.icons),
      controls: lower(shown.controls),
      boxes: lower(shown.boxes),
    };
  }
  // The rail at the window's right edge stays.
  const rail = Math.max(1_572, ...shown.icons.map((one) => one.x)) - 12;
  for (const held of HELD.filter((each) => each.on.test(title))) {
    const [mine, theirs] = [wanted, shown].map((each) => each.words.find((one) => held.from.test(one.says)));
    if (mine === undefined || theirs === undefined) continue;
    const by = theirs.y - mine.y;
    const up = <T extends Rect>(all: readonly T[]): T[] => all.map((one) => (one.x > LIST_W && one.x < rail && (one.y < 0 || one.y > 50) ? { ...one, y: one.y - by } : one));
    shown = { words: up(shown.words), icons: up(shown.icons), controls: up(shown.controls), boxes: up(shown.boxes) };
  }
  const own = (screen: Screen): Screen => {
    let left = screen;
    for (const each of OWN.filter((one) => one.on.test(title))) {
      const from = screen.words.find((one) => each.below.test(one.says));
      if (from === undefined) continue;
      const above = <T extends Rect>(all: readonly T[]): T[] => all.filter((one) => one.x < each.right || one.y <= from.y);
      left = { words: above(left.words), icons: above(left.icons), controls: above(left.controls), boxes: above(left.boxes) };
    }
    return left;
  };
  shown = own(shown);
  wanted = own(wanted);
  const counted = (one: Rect): boolean => WITH_LIST.test(title) || one.x > LIST_W;
  const out: string[] = [];
  const words = pairs(wanted.words, shown.words);
  /**
   * How far what stands above in the same column is off: a gap is told at what stands under it, not down the page. What is
   * scrolled out of sight with nothing above it is as far off as the page under it adds up to: `own`.
   */
  const above = (one: Thing, own: number): number => {
    let best = Number.POSITIVE_INFINITY;
    let off = 0;
    for (const [mine, near] of words) {
      const [down, aside] = [one.y - mine.y, Math.max(0, mine.x - one.x - one.w, one.x - mine.x - mine.w)];
      if (down < 8 || aside > 240 || down + aside / 2 >= best) continue;
      best = down + aside / 2;
      off = middle(near) - middle(mine);
    }
    return best === Number.POSITIVE_INFINITY && one.out === true ? own : off;
  };
  /** Whether a time stands left of it on its line: one is up to 9 px longer than another. */
  const timed = (one: Rect): boolean =>
    wanted.words.some((word) => word.x < one.x && Math.abs(middle(word) - middle(one)) < 6 && one.x - word.x < 420 && /\d:\d\d/.test(word.says));
  const hold = (what: string, ours: Thing[], theirs: Thing[]): void => {
    const found = what === "word" ? words : pairs(ours, theirs);
    const left = new Set(theirs);
    const missing: Thing[] = [];
    for (const one of ours) {
      const near = found.get(one);
      if (near === undefined) {
        missing.push(one);
        continue;
      }
      left.delete(near);
      const x = aside(near, one) / (timed(one) ? 3 : 1);
      const y = middle(near) - middle(one);
      const moved = [
        Math.abs(x) > OFF && one.w > 0 && near.w > 0 ? `x ${Math.round(x)}` : "",
        Math.abs(y) > OFF && (Math.abs(y) > DRIFT || Math.abs(y - above(one, y)) > OFF) ? `y ${Math.round(y)}` : "",
        what === "icon" && Math.abs(near.w - one.w) > 1.5 ? `size ${near.w} for ${one.w}` : "",
        what === "word" && one.w > 0 && Math.abs(near.h - one.h) > 9 ? `tall ${Math.round(near.h)} for ${Math.round(one.h)}` : "",
        near.px && one.px && Math.abs(near.px - one.px) > 0.6 ? `size ${near.px} for ${one.px}` : "",
        near.weight && one.weight && Math.abs(near.weight - one.weight) > 60 ? `weight ${near.weight} for ${one.weight}` : "",
        // A link in a text area is told in the colour of the text round it.
        near.color && one.color && !(near.kind === "TextEdit" && one.link) && apart(near.color, one.color) > 24 ? `colour ${near.color} for ${one.color}` : "",
        Math.abs((near.opacity ?? 1) * seeThrough(near.color ?? "") - (one.opacity ?? 1) * seeThrough(one.color ?? "")) > 0.15
          ? `faded ${(near.opacity ?? 1).toFixed(2)} for ${(one.opacity ?? 1).toFixed(2)}`
          : "",
      ].filter((part) => part !== "");
      if (moved.length > 0 && counted(one))
        out.push(`  differs  ${what} ${JSON.stringify(one.says.slice(0, 60))} at ${at(one)}: ${moved.join(", ")}`);
    }
    // One app may draw in one piece what the other draws in several.
    const bare = (text: string): string => same(text).replaceAll(" ", "");
    const whole = (things: readonly Thing[]): string => things.map((one) => bare(one.says)).join("");
    const [here, there] = [whole(ours), whole(theirs)];
    const told = (one: Thing): boolean => counted(one) && (one.out !== true || WHOLE.test(title));
    for (const one of missing)
      if (told(one) && !(what === "word" && there.includes(bare(one.says))))
        out.push(`  missing  ${what} ${JSON.stringify(one.says.slice(0, 80))} at ${at(one)}${one.out ? " (scrolled)" : ""}`);
    for (const one of left)
      if (told(one) && !(what === "word" && here.includes(bare(one.says))))
        out.push(`  extra    ${what} ${JSON.stringify(one.says.slice(0, 80))} at ${at(one)}${one.out ? " (scrolled)" : ""}`);
  };
  if (flags.includes("--walk")) walk(wanted.words, shown.words);
  hold("word", wanted.words, shown.words);
  hold("icon", wanted.icons, shown.icons);
  // A control is there when one stands in its place; what it is called to a screen reader is each app's own.
  const reaches = (one: Rect, other: Rect): boolean =>
    Math.abs(middle(one) - middle(other)) < 12 &&
    Math.abs(one.x + one.w / 2 - other.x - other.w / 2) < Math.max(12, one.w / 2);
  // A radio button or a checkbox of the web's is the app's whole row, which answers to the same name.
  const held = (one: Thing, other: Thing): boolean =>
    same(one.says) === same(other.says) &&
    one.x > other.x - 12 &&
    one.x + one.w < other.x + other.w + 12 &&
    one.y > other.y - 12 &&
    one.y + one.h < other.y + other.h + 12;
  // A link inside a text is told with that text.
  const linked = (one: Thing): boolean =>
    /^my[a-z0-9]{12}$/.test(one.says) ||
    shown.words.some(
      (word) => word.says !== one.says && same(word.says).includes(same(one.says)) && middle(one) > word.y - 8 && middle(one) < word.y + word.h + 8,
    );
  for (const one of wanted.controls)
    if (counted(one) && one.out !== true && !shown.controls.some((other) => reaches(one, other) || held(one, other)) && !linked(one))
      out.push(`  missing  control ${JSON.stringify(one.says.slice(0, 80))} at ${at(one)}`);
  if (flags.includes("--boxes")) out.push(...boxesApart(wanted.boxes.filter(counted), shown.boxes.filter(counted)));
  const apartOf = (line: string) => KEPT.find((each) => each.on.test(title) && each.what.test(line));
  const real = out.filter((line) => apartOf(line) === undefined);
  kept += out.length - real.length;
  counts[title] = real.length;
  console.log(`## ${title}: ${real.length} of ${wanted.words.length + wanted.icons.length}${out.length > real.length ? `, ${out.length - real.length} meant` : ""}`);
  for (const line of flags.includes("--meant") ? out : real) console.log(line);
  console.log("");
}
const all = Object.values(counts).reduce((sum, one) => sum + Math.max(0, one), 0);
console.log(`${all} differences on ${Object.keys(counts).length} screens, ${kept} meant`);
const file = flags.find((one) => one.startsWith("--count="))?.slice(8);
if (file !== undefined) writeFileSync(file, JSON.stringify(counts, null, 1));
