/**
 * The app's own steps into the server's log, as `trace` lines beside the chats' `chat-open` ones, so a slow start shows
 * which step the wait is in: at launch, from the app's start (`launchedAt`) to the JavaScript running, the link
 * connected, the chat list shown and the first chat's rows drawn; on each return from the background, from the
 * return to the link connected again and the chat on screen read again.
 */
import type { AppClient } from "@omp-app/client";

export type AppStep = "connected" | "list" | "rows" | "chat_read";

/** What a phase waits for before its line is sent; a step that never comes is sent missing after `GIVE_UP_MS`. */
const LAST: Readonly<Record<Phase, AppStep>> = { launch: "rows", resume: "chat_read" };
/**
 * A return from the background is timed to the link connected again and the chat read again; other screens' steps after
 * it (a chat opened later draws its rows) are not part of it. They were, and a resume read as 7 to 18 s on the test
 * iPhone (2026-12-02) when it was a new chat opened that long after an instant one.
 */
const RESUME_STEPS: ReadonlySet<AppStep> = new Set(["connected", "chat_read"]);
const GIVE_UP_MS = 20_000;

type Phase = "launch" | "resume";

interface Run {
  readonly phase: Phase;
  /** `performance.now()` when the phase began. */
  readonly from: number;
  readonly marks: Record<string, number>;
  sent: boolean;
}

/** The marks of a phase so far, as the trace line carries them: whole milliseconds from the phase's start. */
export function stepMarks(from: number, at: Readonly<Partial<Record<AppStep, number>>>) {
  const marks: Record<string, number> = {};
  for (const [step, time] of Object.entries(at))
    if (time !== undefined) marks[`${step}_ms`] = Math.round(time - from);
  return marks;
}

/** An app whose JavaScript starts this long after the app did was started again inside it (an update): that is its start. */
const LAUNCH_WITHIN_MS = 60_000;

/**
 * When the app was started, on `performance.now()`'s clock: `began`, as React Native noted it, or `now` when it noted
 * none. The clock itself says nothing of the app: it counts from the phone's own start (a launch read as 3 days, Dec 2026).
 */
export function launchedAt(now: number, began: number | null | undefined): number {
  return began != null && began > 0 && began <= now && now - began < LAUNCH_WITHIN_MS ? began : now;
}

/** This module is imported by the first screen: the JavaScript has run up to here. */
const jsAt = performance.now();
const launched = launchedAt(
  jsAt,
  (performance as { rnStartupTiming?: { startTime?: number | null } }).rnStartupTiming?.startTime,
);
let run: Run = {
  phase: "launch",
  from: launched,
  marks: { js_ms: Math.round(jsAt - launched) },
  sent: false,
};
let client: AppClient | null = null;
let giveUp: ReturnType<typeof setTimeout> | null = null;

function send(): void {
  if (run.sent || client === null) return;
  run.sent = true;
  if (giveUp !== null) clearTimeout(giveUp);
  client.noteTrace({
    marks: run.marks,
    gaps: [],
    supported: [run.phase === "launch" ? "app-launch" : "app-resume", "native", "react-native"],
  });
}

function arm(): void {
  if (giveUp !== null) clearTimeout(giveUp);
  giveUp = setTimeout(send, GIVE_UP_MS);
}

/** The link the lines go through; the launch's give-up clock starts with it. */
export function timeWith(next: AppClient): void {
  client = next;
  if (!run.sent) arm();
}

/** A step reached: kept the first time in a phase; the phase's last step sends its line. */
export function stepDone(step: AppStep): void {
  if (run.sent) return;
  if (run.phase === "resume" && !RESUME_STEPS.has(step)) return;
  const key = `${step}_ms`;
  if (run.marks[key] !== undefined) return;
  Object.assign(run.marks, stepMarks(run.from, { [step]: performance.now() }));
  if (step === LAST[run.phase]) send();
}

/**
 * The app came back from the background: a new phase starts (an unsent launch line is sent as it is). `still_open` says
 * whether the link outlived the background: then nothing reconnects or reads again, and the line goes at once.
 */
export function resumed(): void {
  send();
  const stillOpen = client?.connectionState === "open";
  run = {
    phase: "resume",
    from: performance.now(),
    marks: { still_open: stillOpen ? 1 : 0 },
    sent: false,
  };
  if (stillOpen) send();
  else arm();
}
