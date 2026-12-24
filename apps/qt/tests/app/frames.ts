import { readFileSync } from "node:fs";

/**
 * What was in the long frames of a trace of Qt's QML profiler (`still.test.ts` keeps them):
 *   bun frames.ts <trace.qtd …>      FRAME_MS: from how long on (60); TOP: how many lines of each (14)
 * For each long frame, and at the end for all of it: what was made (which file and line), which bindings, signal handlers
 * and functions ran, how often, and how long, without (`own`) and with what ran inside them.
 */
const FRAME_MS = Number(process.env.FRAME_MS ?? 60);
const TOP = Number(process.env.TOP ?? 14);
/** Work of the window's thread this close together (ms) is one frame: Qt's own work between is in no range. */
const APART_MS = 6;

interface Kind {
  readonly type: string;
  readonly place: string;
}
interface Range {
  readonly from: number;
  readonly to: number;
  readonly kind: Kind;
  /** Of its time, what went to the ranges inside it. */
  inside: number;
  /** It runs inside another of the same kind, whose time has its own. */
  again: boolean;
}
interface Sum {
  own: number;
  whole: number;
  times: number;
}

const WINDOW = /^(?:Creating|Binding|HandlingSignal|Javascript|Compiling)$/;
const textOf = (block: string, tag: string): string =>
  new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block)?.[1] ?? "";
const numberOf = (attributes: string, name: string): number =>
  Number(new RegExp(`\\b${name}="(-?\\d+)"`).exec(attributes)?.[1] ?? 0);

/** The ranges of the window's thread in the order they began, each knowing what ran inside it. */
function rangesOf(trace: string): Range[] {
  const kinds = new Map<number, Kind>();
  for (const [, index, block = ""] of trace.matchAll(/<event index="(\d+)">([\s\S]*?)<\/event>/g)) {
    const type = textOf(block, "type");
    if (!WINDOW.test(type)) continue;
    const file = textOf(block, "filename").replace(/^.*\//, "");
    const details = textOf(block, "details").replace(/\s+/g, " ").slice(0, 60);
    kinds.set(Number(index), { type, place: `${file}:${textOf(block, "line")} ${details}` });
  }
  const ranges: Range[] = [];
  for (const [, attributes = ""] of trace.matchAll(/<range ([^>]*)\/?>/g)) {
    const kind = kinds.get(numberOf(attributes, "eventIndex"));
    const from = numberOf(attributes, "startTime") / 1e6;
    const long = numberOf(attributes, "duration") / 1e6;
    if (kind !== undefined) ranges.push({ from, to: from + long, kind, inside: 0, again: false });
  }
  ranges.sort((a, b) => a.from - b.from || b.to - a.to);
  const open: Range[] = [];
  for (const range of ranges) {
    while (open.length > 0 && (open.at(-1) as Range).to <= range.from) open.pop();
    const over = open.at(-1);
    if (over !== undefined) over.inside += range.to - range.from;
    range.again = open.some((one) => one.kind === range.kind);
    open.push(range);
  }
  return ranges;
}

function tell(ranges: readonly Range[]): void {
  const sums = new Map<Kind, Sum>();
  for (const range of ranges) {
    const sum = sums.get(range.kind) ?? { own: 0, whole: 0, times: 0 };
    sum.own += range.to - range.from - range.inside;
    if (!range.again) sum.whole += range.to - range.from;
    sum.times += 1;
    sums.set(range.kind, sum);
  }
  const line = ([kind, sum]: [Kind, Sum]): string =>
    `  ${sum.own.toFixed(1).padStart(7)} own ${sum.whole.toFixed(1).padStart(7)} with ${String(sum.times).padStart(5)} × ${kind.type.padEnd(14)} ${kind.place}`;
  const types = new Map<string, Sum>();
  for (const [{ type }, sum] of sums) {
    const all = types.get(type) ?? { own: 0, whole: 0, times: 0 };
    types.set(type, { own: all.own + sum.own, whole: 0, times: all.times + sum.times });
  }
  console.log(
    `  ${[...types].map(([type, sum]) => `${type} ${sum.own.toFixed(0)} ms in ${sum.times}`).join(" | ")}`,
  );
  const all = [...sums];
  for (const [kind, sum] of all.sort((a, b) => b[1].own - a[1].own).slice(0, TOP))
    console.log(line([kind, sum]));
  console.log("  … by the time with what ran inside:");
  for (const [kind, sum] of all.sort((a, b) => b[1].whole - a[1].whole).slice(0, TOP))
    console.log(line([kind, sum]));
}

const every: Range[] = [];
for (const file of process.argv.slice(2)) {
  const ranges = rangesOf(readFileSync(file, "utf8"));
  every.push(...ranges);
  const frames: Range[][] = [];
  let end = Number.NEGATIVE_INFINITY;
  for (const range of ranges) {
    if (range.from > end + APART_MS) frames.push([]);
    frames.at(-1)?.push(range);
    end = Math.max(end, range.to);
  }
  for (const frame of frames) {
    const from = (frame[0] as Range).from;
    const long = Math.max(...frame.map((range) => range.to)) - from;
    if (long < FRAME_MS) continue;
    console.log(`\n== ${file.replace(/^.*\//, "")}: ${long.toFixed(0)} ms at ${from.toFixed(0)}`);
    tell(frame);
  }
}
console.log("\n== all of it");
tell(every);
