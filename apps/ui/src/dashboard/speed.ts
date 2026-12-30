/**
 * How smoothly the person's apps ran (`A0.moments`), for the dashboards' Speed, the web's and the iPhone app's: the slow
 * moments they could notice for each minute of use (the owner, Dec 22: "alerts/min of use … maybe with that work on a
 * graph of some sort"), whose each was, and what happened around it in words. No DOM, React's hooks only.
 */
import type { AppClient } from "@omp-app/client";
import {
  type MomentBlame,
  type MomentBlames,
  type MomentStep,
  MomentsPort,
  MomentsSummary,
  type MomentTold,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { checkedBy, lastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { problemWords } from "./problems";

/** How many days the graph looks back. */
export const SPEED_DAYS = 14;
const SPEED_LATER = "How smoothly your apps run comes with the next server update.";
/** How many of a kind's newest moments are shown. */
const RECENT_SHOWN = 12;

/** Whose a slow moment was, in the order the graph stacks them. */
export const BLAMES: readonly {
  readonly id: MomentBlame;
  readonly label: string;
  readonly words: string;
}[] = [
  { id: "network", label: "Network", words: "The connection was slow, lost data or was gone." },
  {
    id: "design",
    label: "App's data",
    words: "The app sent too much, or needed too many trips, while the connection was fine.",
  },
  { id: "app", label: "App busy", words: "The app itself was busy drawing or working things out." },
  { id: "server", label: "Server", words: "The server took that long to answer." },
  { id: "unexplained", label: "Not known", words: "The app's recording does not say why." },
];

interface Used {
  readonly useMs: number;
  readonly moments: number;
  readonly blames: MomentBlames;
}

/** The room a day's name takes under its bar (`Dec 22` in small figures) with the gap to the next, in px. */
const LABEL_PX = 40;

/** One in how many bars says its day, so that the days stand side by side in a graph this wide: 1 where all fit. */
export const labelEvery = (width: number, bars: number): number =>
  Math.max(1, Math.ceil((LABEL_PX * bars) / Math.max(1, width)));

/**
 * The bars that say their day under them: one in `every` (`labelEvery`) counted back from the last, and the chosen one in
 * place of those it would run into. None while the graph is not measured yet (null).
 */
export function labelledBars(
  bars: readonly SpeedBar[],
  chosen: string | null,
  every: number | null,
): ReadonlySet<string> {
  if (every === null) return new Set();
  const at = bars.findIndex((bar) => bar.key === chosen);
  const named = bars.filter(
    (_, index) =>
      index === at ||
      ((bars.length - 1 - index) % every === 0 && (at < 0 || Math.abs(index - at) >= every)),
  );
  return new Set(named.map((bar) => bar.key));
}

/** Less use than this says nothing of a rate. */
const LEAST_USE_MS = 60_000;

/** Slow moments in a minute of use; null for too little use to say. */
export function rateOf({ useMs, moments }: Pick<Used, "useMs" | "moments">): number | null {
  return useMs < LEAST_USE_MS ? null : moments / (useMs / 60_000);
}

/** A rate as a person reads it: `12`, `2.2`, `0.05`, `0`. */
export function rateWords(rate: number): string {
  if (rate === 0) return "0";
  if (rate >= 9.95) return String(Math.round(rate));
  return rate >= 0.095 ? rate.toFixed(1) : rate.toFixed(2);
}

/** Everything of some days together. */
export function together(some: readonly Used[]): Used {
  const blames = { network: 0, server: 0, design: 0, app: 0, unexplained: 0 };
  let useMs = 0;
  let moments = 0;
  for (const each of some) {
    useMs += each.useMs;
    moments += each.moments;
    for (const { id } of BLAMES) blames[id] += each.blames[id];
  }
  return { useMs, moments, blames };
}

/** Two versions are compared once each was used this long. */
const COMPARED_MS = 10 * 60_000;

/**
 * Whether a version runs worse or better for its person than the one before it, by half again or a third less; null when
 * neither, or when one was used too little to say.
 */
export function against(before: Used | undefined, now: Used): "worse" | "better" | null {
  if (before === undefined || before.useMs < COMPARED_MS || now.useMs < COMPARED_MS) return null;
  const was = rateOf(before) ?? 0;
  const is = rateOf(now) ?? 0;
  // A few moments either way are chance.
  if (Math.max(before.moments, now.moments) < 5) return null;
  if (is >= was * 1.5) return "worse";
  return is <= was / 1.5 ? "better" : null;
}

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const dayByName = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** `2026-12-22` as `Dec 22`. */
export const dayWords = (name: string): string => dayByName.format(new Date(`${name}T00:00:00Z`));

/** `Dec 22, 5:18 PM`, here. */
export const timeWords = (at: number): string => `${day.format(at)}, ${clock.format(at)}`;

/**
 * A version as its person knows it: the iPhone app names the update it runs by the time it was made, a page only by its
 * build's file, so it is known by the server it came with.
 */
export function versionWords({
  app,
  server,
}: {
  readonly app: string;
  readonly server: string | null;
}): string {
  const update = /^\S+ (\d{13})$/.exec(app)?.[1];
  if (update !== undefined) return `Update of ${timeWords(Number(update))}`;
  // The desktop app has versions of its own.
  if (/^\d+\.\d+\.\d+$/.test(app)) return `Version ${app}`;
  return server === null ? "An older version" : `Version ${server}`;
}

/** How long, or how far, something was: `240 ms`, `2.9 s`, `340 pt`. */
export function amountWords(amount: number, unit: "ms" | "pt"): string {
  if (unit === "pt") return `${Math.round(amount)} pt`;
  if (amount < 1_000) return `${Math.round(amount)} ms`;
  return `${(amount / 1_000).toFixed(amount < 9_950 ? 1 : 0)} s`;
}

/** How long the app was used: `under a minute`, `23 min`, `1 h 5 min`. */
export function usedWords(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under a minute";
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes} min` : `${hours} h ${minutes % 60} min`;
}

/** One bar of the graph: a day or a version. */
export interface SpeedBar {
  readonly key: string;
  /** Under it: `Dec 22`; a version's own is short, as many stand side by side. */
  readonly label: string;
  /** Whether the app was used at all then. */
  readonly used: boolean;
  /** Slow moments in a minute of use; null for too little use to say. */
  readonly rate: number | null;
  readonly rateWords: string;
  readonly blames: MomentBlames;
  /** A version beside the one before it. */
  readonly against: "worse" | "better" | null;
  /** All of it in a sentence. */
  readonly words: string;
}

const DAY_MS = 86_400_000;
const NONE = {
  useMs: 0,
  moments: 0,
  blames: { network: 0, server: 0, design: 0, app: 0, unexplained: 0 },
};

/** The last `SPEED_DAYS` days' names here, oldest first (`2026-12-22`). */
function lastDays(now: number): string[] {
  const name = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return Array.from({ length: SPEED_DAYS }, (_, back) =>
    name.format(now - (SPEED_DAYS - 1 - back) * DAY_MS),
  );
}

function barOf(
  key: string,
  label: string,
  name: string,
  used: Used,
  before: Used | undefined,
): SpeedBar {
  const rate = rateOf(used);
  const compared = against(before, used);
  const most = BLAMES.filter(({ id }) => used.blames[id] > 0)
    .sort((a, b) => used.blames[b.id] - used.blames[a.id])
    .map(({ id, label: whose }) => `${whose} ${used.blames[id]}`);
  const moments = used.moments === 1 ? "1 slow moment" : `${used.moments} slow moments`;
  return {
    key,
    label,
    used: used.useMs > 0 || used.moments > 0,
    rate,
    rateWords: rate === null ? "" : rateWords(rate),
    blames: used.blames,
    against: compared,
    words:
      used.useMs === 0 && used.moments === 0
        ? `${name}: not used.`
        : `${name}: ${rate === null ? "" : `${rateWords(rate)} a minute, `}${moments} in ${usedWords(used.useMs)} of use${compared === null ? "" : `, ${compared} than the version before`}.${most.length === 0 ? "" : ` ${most.join(", ")}.`}`,
  };
}

/** The graph's bars: the last two weeks' days, unused ones too, or the versions in the order they were used. */
export function speedBars(
  summary: MomentsSummary,
  by: "day" | "version",
  now: number,
): readonly SpeedBar[] {
  if (by === "day") {
    const used = new Map(summary.days.map((each) => [each.day, each]));
    return lastDays(now).map((name) =>
      barOf(name, dayWords(name), dayWords(name), used.get(name) ?? NONE, undefined),
    );
  }
  return summary.versions.map((version, at) =>
    barOf(
      version.app,
      day.format(version.from),
      versionWords(version),
      version,
      summary.versions[at - 1],
    ),
  );
}

/** How it runs now, beside how it ran before: today, or the last day the app was used. */
export function speedHeadline(
  summary: MomentsSummary,
  now: number,
): { readonly rate: string; readonly words: string } {
  const last = summary.days.at(-1);
  if (last === undefined) return { rate: "0", words: "slow moments: not used yet." };
  const when = last.day === lastDays(now).at(-1) ? "today" : `on ${dayWords(last.day)}`;
  const rate = rateOf(last);
  const before = rateOf(together(summary.days.slice(0, -1)));
  const was = before === null ? "" : `; ${rateWords(before)} in the days before`;
  if (rate === null)
    return {
      rate: String(last.moments),
      words: `slow ${last.moments === 1 ? "moment" : "moments"} ${when}, in ${usedWords(last.useMs)} of use${was === "" ? "" : `${was} a minute`}.`,
    };
  return {
    rate: rateWords(rate),
    words: `slow moments a minute ${when}, in ${usedWords(last.useMs)} of use${was}.`,
  };
}

/** What a kind of moment is called, starting as a sentence does. */
export function kindWords(name: string): string {
  if (name === "held") return "Froze for a moment";
  const said = name.replace(/ \(left\)$/, ", left before it was there");
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** A device's kind as its person calls it: `iphone` is their iPhone, `browser-gecko` a page in a browser. */
export function deviceWords(device: string): string {
  if (device.startsWith("iphone")) return "iPhone";
  if (device.startsWith("ipad")) return "iPad";
  if (device.startsWith("omp-desktop")) return "Desktop";
  // The desktop app from before it, a window with the web page in it.
  if (device.startsWith("desktop")) return "Old desktop app";
  return device.startsWith("browser") ? "Browser" : kindWords(device);
}

/** What the app asks the server for, by the call's name; the first that fits. */
const ASKED: readonly (readonly [RegExp, string])[] = [
  [/readEntryWindows$/, "other chats' new messages"],
  [/readEntryWindow$/, "the chat's messages"],
  [/readEntryOutput$/, "an opened step"],
  [/subagent/i, "the chat's subagents"],
  [/^A0\.agents/, "your agents"],
  [/^A0\.broadcasts/, "the messages to all"],
  [/^A0\.persistentChats/, "your persistent agents"],
  [/^A0\.wakeUps/, "the wake-ups"],
  [/^A0\.watches/, "the watches"],
  [/^A0\.yourYes/, "what needs your yes"],
  [/usage/i, "your usage"],
  [/^A1\.session/, "the chat list"],
  [/^A0\.chatSession\.open$/, "the chat to open"],
  [/^A0\.chatSession\.event/, "what happens in the chat"],
  [/^A0\.chatSession/, "the chat's state"],
  [/^A0\.chatSearch/, "the search"],
  [/^A0\.pictures/, "a message's picture"],
  [/^A0\.threads/, "Workbench"],
  [/^A0\.todos/, "the to-do list"],
  [/^A0\.tasks/, "the scheduled tasks"],
  [/^A0\.(stats|moments)/, "the statistics"],
  [/^A0\.(status|runningChats)/, "the running chats"],
  [/^A0\.questions/, "the questions"],
  [/^A0\.shares/, "the shared links"],
  [/^A0\.browser/, "the browser"],
  [/^A0\.deviceAccess/, "agent access"],
  [/^A0\.(devices|push)/, "your devices"],
  [/^A0\.app/, "the app's own state"],
  [/^A1\.(draft|attachment|pasteFile)/, "the text not sent yet"],
  [/^A1\.(fileSearch|workspaceFiles|urlCatalog)/, "the files"],
  [/^A1\.git/, "the folder's changes"],
  [/^A1\.(mcp|extension)/, "the tools"],
  [/^A1\.speech/, "voice input"],
  [/^A1\.secret/, "the saved secrets"],
  [/^A1\./, "the settings"],
];
/** A call in its person's words: `A0.todos.list` is the to-do list. */
export const asked = (call: string): string => ASKED.find(([name]) => name.test(call))?.[1] ?? call;

const sized = (step: MomentStep): string =>
  step.kb === undefined || step.kb < 1 ? "" : ` (${Math.round(step.kb)} KB)`;
const PLAIN: Readonly<Record<string, string>> = {
  tap: "You tapped",
  types: "You typed",
  scrolls: "You scrolled",
  "finger scrolls": "You scrolled",
  "scroll rests": "The scroll came to rest",
  "opens chat": "The chat opened",
  "newest messages landed": "The newest messages were taken in",
  "older messages landed": "Older messages were taken in",
  "drew rows": "Messages were drawn",
  "drew transcript": "The messages were drawn",
  "worked out rows": "The messages were worked out",
  "drew chat": "The chat was drawn",
  "drew chat list": "The chat list was drawn",
  "drew message box": "The message box was drawn",
  "app left the front": "You left the app",
  "app back in front": "You came back to the app",
  "link open": "Connected",
  "link connecting": "Connecting",
  "link reconnecting": "The connection was lost",
  "link lost": "The connection was lost",
  "ping lost": "A test signal to the server never came back",
};

/** One step of a recording in words: what happened, how much of it, how long it took. */
export function stepWords(step: MomentStep): string {
  const { what } = step;
  const took = step.took === undefined ? "" : amountWords(step.took, "ms");
  const held =
    step.ms === undefined || step.ms < 8 ? "" : `, busy for ${amountWords(step.ms, "ms")}`;
  const times = (step.times ?? 1) > 1 ? `, ${step.times} times` : "";
  if (what === "ping" || what === "waiting for ping")
    return `A test signal to the server took ${took}${what === "ping" ? "" : " and was not back yet"}`;
  if (what.startsWith("answer subscribe "))
    return `Began to follow ${asked(what.slice(17))} after ${took}${held}`;
  if (what.startsWith("answer unsubscribe "))
    return `Stopped following ${asked(what.slice(19))} after ${took}${held}`;
  if (what.startsWith("answer "))
    return `Got ${asked(what.slice(7))} after ${took}${sized(step)}${held}`;
  if (what.startsWith("waiting for "))
    return `Still waiting for ${asked(what.slice(12))} after ${took}`;
  if (what.startsWith("news ")) return `News from the server came${sized(step)}${times}${held}`;
  if (what.startsWith("click ")) return `You clicked ${what.slice(6)}${times}`;
  if (what.startsWith("key ")) return `You pressed ${what.slice(4)}${times}`;
  if (what.startsWith("screen ")) return `The ${what.slice(7)} screen opened`;
  if (what.startsWith("drew ") && PLAIN[what] === undefined)
    return `${kindWords(what.slice(5))} was drawn${times}${held}`;
  const count = step.n === undefined ? "" : ` (${step.n})`;
  return `${PLAIN[what] ?? kindWords(what)}${count}${times}${held}`;
}

/** The app's own names for its work and its link, as its person would say them within a sentence. */
const DOING: readonly (readonly [RegExp, string])[] = [
  [/\bdrew transcript\b/g, "drawing the messages"],
  [/\bdrew rows\b/g, "drawing messages"],
  [/\bdrew chat list\b/g, "drawing the chat list"],
  [/\bdrew message box\b/g, "drawing the message box"],
  [/\bdrew chat\b/g, "drawing the chat"],
  [/\bdrew /g, "drawing "],
  [/\bworked out rows\b/g, "working out the messages"],
  [/\bnewest messages landed\b/g, "taking in the newest messages"],
  [/\bolder messages landed\b/g, "taking in older messages"],
  [/\bscreen ([^,;]+)/g, "opening the $1 screen"],
  [/\blink open\b/g, "connecting again"],
  [/\blink (?:(?:re)?connecting|lost)\b/g, "losing the connection"],
  [/\b(?:un)?subscribe (?=A[01]\.)/g, ""],
  [/\breading (?=A[01]\.)/g, "taking in "],
  [/\bnews (?=A[01]\.)/g, "news of "],
  [/\ba ping beside it took\b/g, "a test signal took"],
  [/\bno ping beside it\b/g, "no test signal was sent"],
  [/\b(\d+) of (\d+) pings lost\b/g, "$1 of $2 test signals were lost"],
  [/\bthe link was down\b/g, "the connection was gone for"],
  [/\bthe link\b/g, "the connection"],
];

/** Why a moment came, from the server's sentence about it (`verdict.ts`), in its person's words. */
export function whyWords(why: string): string {
  const plain = DOING.reduce((text, [name, words]) => text.replace(name, words), why).replace(
    /\bA[01]\.[\w.:]*\w/g,
    asked,
  );
  // "as drew chat, drew chat, drew chat": what came just before something moved, once each.
  if (!plain.startsWith("as ")) return kindWords(plain);
  const steps = plain
    .slice(3)
    .split(", ")
    .map((step) => step.replace(/ \(\d+\)$/, ""));
  return `While ${[...new Set(steps)].join(", ")}`;
}

/** When a step began, from the moment's start: `-1.2 s`, `0 s`, `+2.9 s`. */
export function stepTime(at: number): string {
  const seconds = (Math.abs(at) / 1_000).toFixed(1);
  return seconds === "0.0" ? "0 s" : `${at < 0 ? "-" : "+"}${seconds} s`;
}

const timeZone = (): string | undefined => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What this device saw last of a device's summary: shown at once while it is read again. */
const kept = (device: string) =>
  lastSeen<MomentsSummary>(`speed:${device}`, checkedBy(MomentsSummary));

/** The summary of `device` (the most used without one), read once the part is `shown`. */
export function useSpeed(
  client: AppClient,
  device: string | undefined,
  shown = true,
): { readonly summary: MomentsSummary | null; readonly problem: string | null } {
  const name = device ?? "";
  const [read, setRead] = useState(() => ({ of: name, summary: kept(name).get() ?? null }));
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!shown) return;
    let active = true;
    setProblem(null);
    setRead((was) => (was.of === name ? was : { of: name, summary: kept(name).get() ?? null }));
    client
      .port(MomentsPort)
      .summary({
        days: SPEED_DAYS,
        ...(name === "" ? {} : { device: name }),
        ...(timeZone() === undefined ? {} : { timeZone: timeZone() }),
      })
      .then(
        (summary) => {
          kept(name).set(summary);
          if (active) setRead({ of: name, summary });
        },
        (failure: unknown) =>
          active && setProblem(problemWords(failure, SPEED_LATER, "read how your apps run")),
      );
    return () => {
      active = false;
    };
  }, [client, name, shown]);
  const summary = read.of === name ? read.summary : null;
  const reading = shown && summary === null && problem === null;
  useWaitProbe(client, "dashboard: speed", reading, "dashboard");
  return { summary, problem };
}

/** The newest moments of one kind, with what happened around each. */
export function useRecentMoments(
  client: AppClient,
  device: string,
  name: string,
): { readonly moments: readonly MomentTold[] | null; readonly problem: string | null } {
  const [moments, setMoments] = useState<readonly MomentTold[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    client
      .port(MomentsPort)
      .recent({ device, name, limit: RECENT_SHOWN })
      .then(
        (told) => active && setMoments(told.moments),
        (failure: unknown) =>
          active && setProblem(problemWords(failure, SPEED_LATER, "read what happened")),
      );
    return () => {
      active = false;
    };
  }, [client, device, name]);
  useWaitProbe(
    client,
    "dashboard: a slow moment",
    moments === null && problem === null,
    "dashboard",
  );
  return { moments, problem };
}
