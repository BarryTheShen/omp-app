/**
 * The app's errors and crashes, in the server's debug log (`client.error` lines, page `ios-app`), so they are seen
 * without anyone sending them:
 * - JavaScript errors (fatal or not), promises rejected with no handler, and `console.error`/`console.warn`;
 * - a crash in native code, which ends the app before it can say anything: a flight recorder on the phone keeps the
 *   last things the app did and whether it was in front; a launch that finds it was in front, never sent to the
 *   background and never closed, reports that the app ended unexpectedly, with the recording.
 * Reports wait on the phone until a link to the server is open, so one made as the app dies goes at the next launch.
 */
import type { AppClient } from "@omp-app/client";
import { AppPort, type ClientErrorReport } from "@omp-app/contracts";
import { File, Paths } from "expo-file-system";
import { AppState } from "react-native";

/** What the recorder keeps: the last things the app did. */
const MOST_CRUMBS = 200;
/** The recording a crash report carries: its last lines. */
const CRASH_CRUMBS = 60;
/** Reports kept for the server at most; the oldest go first. */
const MOST_PENDING = 30;
/** Console lines reported at most per minute (the server keeps its own limit too). */
const CONSOLE_PER_MINUTE = 10;
const PAGE = "ios-app";

interface Recorder {
  /** In front and running: still true at the next launch means it ended there. */
  running: boolean;
  startedAt: string;
  crumbs: string[];
  /** Reports not yet sent to the server. */
  pending: ClientErrorReport[];
}

const recorderFile = () => new File(Paths.document, "flight-recorder.json");
const recorder: Recorder = {
  // iOS may start the app in the background (its background check): only a run in front counts as a crash.
  running: AppState.currentState !== "background",
  startedAt: new Date().toISOString(),
  crumbs: [],
  pending: [],
};
let client: AppClient | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let consoleWindow = { start: 0, count: 0 };

function save(): void {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = null;
  try {
    recorderFile().write(JSON.stringify(recorder));
  } catch {
    // A full disk keeps the recording in memory only.
  }
}

/** Saved within a second: a burst of lines writes once. */
function saveSoon(): void {
  if (saveTimer === null) saveTimer = setTimeout(save, 1_000);
}

/** One line in the flight recorder: what the app did (a screen, a tap on a main control, the link, an error). */
export function crumb(what: string): void {
  recorder.crumbs.push(`${new Date().toISOString().slice(11, 23)} ${what}`);
  if (recorder.crumbs.length > MOST_CRUMBS)
    recorder.crumbs.splice(0, recorder.crumbs.length - MOST_CRUMBS);
  saveSoon();
}

/** Forgets what happened and what is not sent yet: it is of a server the person forgot. */
export function forgetReports(): void {
  recorder.crumbs = [];
  recorder.pending = [];
  save();
}

function flush(): void {
  const link = client;
  if (link === null || recorder.pending.length === 0) return;
  const sending = recorder.pending.splice(0);
  save();
  for (const report of sending) {
    void link
      .port(AppPort)
      .reportClientError(report)
      .catch(() => {
        // Not taken now: it waits for the next link, still on the phone.
        recorder.pending.push(report);
        save();
      });
  }
}

function report(kind: ClientErrorReport["kind"], message: string, stack?: string): void {
  recorder.pending.push({
    kind,
    message: message.slice(0, 2_000),
    ...(stack === undefined ? {} : { stack: stack.slice(0, 8_000) }),
    page: PAGE,
  });
  if (recorder.pending.length > MOST_PENDING)
    recorder.pending.splice(0, recorder.pending.length - MOST_PENDING);
  // Written now: a fatal error ends the app before a timer would.
  save();
  flush();
}

function describe(value: unknown): { message: string; stack?: string } {
  if (value instanceof Error)
    return {
      message: `${value.name}: ${value.message}`,
      ...(value.stack ? { stack: value.stack } : {}),
    };
  try {
    return { message: typeof value === "string" ? value : JSON.stringify(value) };
  } catch {
    return { message: String(value) };
  }
}

/** The link reports go through: what waited on the phone goes now. */
export function reportWith(next: AppClient): void {
  client = next;
  flush();
}

/**
 * The app restarts itself (Restart to update): its run ends in front on purpose, so the next launch reports no crash.
 * Written at once, before the restart ends the run.
 */
export function restarting(why: string): void {
  recorder.running = false;
  crumb(`restart: ${why}`);
  save();
}

/** A problem the app noticed itself (an update that would not download), for the server's debug log. */
/** Trial: what the list did up to now, in pieces. */
export function reportList(what: string): void {
  setTimeout(() => {
    const lines = (globalThis as unknown as { __lt?: string[] }).__lt ?? [];
    const pieces: string[] = [""];
    for (const line of lines.slice(-420)) {
      if ((pieces.at(-1) ?? "").length + line.length > 7_000) pieces.push("");
      pieces[pieces.length - 1] += `${line}\n`;
    }
    pieces.forEach((piece, at) => {
      report("error", `LIST ${what} ${at + 1}/${pieces.length}`, piece);
    });
  }, 900);
}

/** Trial: a line among them. */
export function traceList(...said: readonly unknown[]): void {
  const all = globalThis as unknown as { __lt?: string[] };
  all.__lt ??= [];
  all.__lt.push([Math.round(performance.now() % 1000000), "APP", ...said].join(" "));
}

export function reportProblem(message: string): void {
  crumb(`problem ${message.slice(0, 120)}`);
  report("error", message);
}

/** Reads the last run's recording, then watches this one. Runs once, before the first screen. */
function start(): void {
  let last: Recorder | null = null;
  try {
    const file = recorderFile();
    if (file.exists) last = JSON.parse(file.textSync()) as Recorder;
  } catch {
    last = null;
  }
  recorder.pending = last?.pending ?? [];
  if (last?.running === true) {
    recorder.pending.push({
      kind: "error",
      message: `The app ended unexpectedly while in front (a crash in native code, or iOS ended it); that run began ${last.startedAt}.`,
      stack: ["Its last steps:", ...last.crumbs.slice(-CRASH_CRUMBS)].join("\n").slice(0, 8_000),
      page: PAGE,
    });
  }
  crumb("launch");
  save();

  // In front or not: a run sent to the background is not a crash if iOS ends it there.
  AppState.addEventListener("change", (state) => {
    recorder.running = state === "active";
    crumb(`app ${state}`);
    save();
  });

  // JavaScript errors: reported, then React Native's own handling (a fatal one ends the app).
  const errorUtils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  const previous = errorUtils?.getGlobalHandler();
  errorUtils?.setGlobalHandler((error, isFatal) => {
    const { message, stack } = describe(error);
    crumb(`${isFatal ? "fatal " : ""}error ${message.slice(0, 120)}`);
    if (isFatal) recorder.running = false;
    report("error", `${isFatal ? "Fatal: " : ""}${message}`, stack);
    previous?.(error, isFatal);
  });

  // Promises rejected with nothing to handle them: React Native tracks them only in development builds.
  (globalThis as { HermesInternal?: HermesLike }).HermesInternal?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_id, rejection) => {
      const { message, stack } = describe(rejection);
      crumb(`unhandled rejection ${message.slice(0, 120)}`);
      report("unhandledrejection", message, stack);
    },
    onHandled: () => {},
  });

  // console.error and console.warn: reported as before, a few a minute.
  for (const level of ["error", "warn"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      const now = Date.now();
      if (now - consoleWindow.start > 60_000) consoleWindow = { start: now, count: 0 };
      if (consoleWindow.count >= CONSOLE_PER_MINUTE) return;
      consoleWindow.count += 1;
      const message = args.map((arg) => describe(arg).message).join(" ");
      crumb(`console.${level} ${message.slice(0, 120)}`);
      report("console", `console.${level}: ${message}`);
    };
  }
}

interface ErrorUtilsLike {
  getGlobalHandler(): (error: unknown, isFatal?: boolean) => void;
  setGlobalHandler(handler: (error: unknown, isFatal?: boolean) => void): void;
}

interface HermesLike {
  enablePromiseRejectionTracker?: (options: {
    allRejections: boolean;
    onUnhandled: (id: number, rejection: unknown) => void;
    onHandled: (id: number) => void;
  }) => void;
}

start();
