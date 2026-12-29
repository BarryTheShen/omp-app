/**
 * The phone over a bad line (`SIM_PART=line` of `sim-check.ts`): the line itself, a program beside the check, and what
 * the app said it waited for. The app times each wait a person can see (`useWaitProbe`) and tells the server, whose
 * network log keeps them; a place that stands there at once waits for nothing, and nothing is told of it.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { LIMITS } from "../../web/bad-lines/limits";

const SERVE = resolve(import.meta.dir, "../../../packages/server/test/bad-line/serve.ts");

export interface Line {
  /** Makes the line `what` (`serve.ts`); how many bytes came down it so far. */
  become(what: string): Promise<number>;
  close(): void;
}

/**
 * A line to the server at `port` of this Mac, at the same port of its IPv6 address: `localhost` is that one first, and
 * the server, which listens at 127.0.0.1 only, takes a request to `localhost` at its own port as one to itself.
 */
export async function startLine(port: number): Promise<Line> {
  const child = spawn("bun", [SERVE, "::1", String(port), String(port)], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const said = async (): Promise<number> => {
    const { value, done } = await lines.next();
    if (done === true) throw new Error("the bad line ended");
    return Number(value.split(" ").at(-1));
  };
  await said();
  return {
    become: (what) => {
      child.stdin.write(`${what}\n`);
      return said();
    },
    close: () => child.kill(),
  };
}

export interface Wait {
  readonly name: string;
  readonly ms: number;
}

/** The lines of the server's network log that hold `words`; `logs` is the server's log folder. */
function logged(logs: string, words: string): string[] {
  const folder = join(logs, "netlog");
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .sort()
    .flatMap((day) => readFileSync(join(folder, day), "utf8").split("\n"))
    .filter((line) => line.includes(words));
}

/** Every wait the app told of so far, in the order they came. */
export const waitsTold = (logs: string): Wait[] =>
  logged(logs, '"ev":"wait"').map((line) => JSON.parse(line) as Wait);

/**
 * How long the server stood still at most since `from`, in ms: it says so itself every half minute. On a build Mac out of
 * breath every program can stand for 20 s, and what the app waited for then says nothing of the line.
 */
export function stoodStill(logs: string, from: number): number {
  const lags = readFileSync(join(logs, "omp-app.log"), "utf8")
    .split("\n")
    .filter((line) => line.includes(" stats ") && Date.parse(line.split(" ")[0] ?? "") >= from)
    .map((line) => Number(/ loop_lag_ms=(\d+)/.exec(line)?.[1] ?? 0));
  return Math.max(0, ...lags);
}

/** How many times the app told of its use so far: once a minute, and as it leaves the front. */
export const reportsTold = (logs: string): number => logged(logs, '"ev":"device"').length;

const EVENING = LIMITS.evening;
/**
 * What the newest of something may take, whether it was seen before or not: the app shows what it kept meanwhile. The
 * rest is there at once the second time; a busy simulator draws it a second late.
 */
const NEWEST = /^(chat: newest messages|chat: older messages|chat: an opened step|send: )/;
const DRAWN_LATE_MS = 1_000;
/**
 * The first list of its models omp gives on a computer waits up to 10 s for its catalogue from the internet, whatever
 * the line from here to the server is (5.8 and 10.8 s on two build Macs).
 */
const CATALOGUE = "models: list";
const CATALOGUE_MS = 10_000;

export const limitOf = (name: string, round: number): number => {
  if (name === CATALOGUE && round === 0) return EVENING.first + CATALOGUE_MS;
  if (name.startsWith("send: ")) return EVENING.sent;
  if (NEWEST.test(name)) return EVENING.live;
  return round === 0 ? EVENING.first : EVENING.again + DRAWN_LATE_MS;
};

const seconds = (ms: number): string => (ms / 1_000).toFixed(1);

/** A table of the longest wait in each place, the first time and once more, those over their limit in bold; and these. */
export function waitTable(rounds: readonly (readonly Wait[])[]): {
  readonly table: readonly string[];
  readonly over: readonly string[];
} {
  const longest = (name: string, round: number): number | undefined => {
    const all = (rounds[round] ?? []).filter((wait) => wait.name === name).map(({ ms }) => ms);
    return all.length === 0 ? undefined : Math.max(...all);
  };
  const names = [...new Set(rounds.flat().map(({ name }) => name))].sort();
  const over: string[] = [];
  const cell = (name: string, round: number): string => {
    const ms = longest(name, round);
    if (ms === undefined) return "at once";
    if (ms <= limitOf(name, round)) return seconds(ms);
    over.push(`${name}: ${seconds(ms)} s (${seconds(limitOf(name, round))} at most)`);
    return `**${seconds(ms)}**`;
  };
  return {
    table: [
      "| What was waited for (seconds) | First | Again |",
      "|---|---|---|",
      ...names.map((name) => `| ${name} | ${cell(name, 0)} | ${cell(name, 1)} |`),
    ],
    over,
  };
}
