import { type DeviceEvent, MOST_MOMENT_STEPS, type MomentStep, pastLine } from "@omp-app/contracts";

/**
 * The app's recording of its own last minute, so a moment its person notices (a wait, a lag spike, something that moved
 * by itself) is told with what happened around it (the owner, Dec 22: "it should have logs, what happened during those
 * lag spikes … Simply telling u that its slow doesn't do much"). Every app that runs this client notes its steps here:
 * what came over the link and how long reading it held the app, what was worked out and drawn, and what the person did.
 * Names, times and sizes only: never anything typed or shown.
 *
 * Its times are `performance.now()`'s, which goes on evenly when the wall clock is set.
 */

/** What a step says beside its name and time (`MomentStep`). */
export type StepMore = Omit<MomentStep, "at" | "what" | "times">;

interface Step extends StepMore {
  readonly at: number;
  readonly what: string;
  /** When it was over: its hold's end, its answer's arrival. */
  readonly end: number;
  readonly times: number;
}

/** A busy minute: a reply that streams notes several a second. */
const MOST_KEPT = 1_200;
/** The same step again this soon is one step done so many times. */
const AGAIN_WITHIN_MS = 400;
/** A moment's recording starts this long before it: what led to it. */
const BEFORE_MS = 3_000;

let kept: Step[] = [];
let place: { readonly screen?: string; readonly chat?: string } = {};

function joined(a: Step, b: Step): Step {
  const sum = (left?: number, right?: number) =>
    left === undefined && right === undefined ? undefined : (left ?? 0) + (right ?? 0);
  const ms = sum(a.ms, b.ms);
  const kb = sum(a.kb, b.kb);
  // Rows and entries are counted at once, not over again: the most of any one time.
  const n = a.n === undefined && b.n === undefined ? undefined : Math.max(a.n ?? 0, b.n ?? 0);
  return {
    at: a.at,
    what: a.what,
    end: Math.max(a.end, b.end),
    times: a.times + b.times,
    ...(ms === undefined ? {} : { ms }),
    ...(kb === undefined ? {} : { kb }),
    ...(n === undefined ? {} : { n }),
  };
}

/** Whether `next` is `last` done again: an answer never is, as each has its own call and wait. */
const again = (last: Step | undefined, next: Step): last is Step =>
  last?.what === next.what &&
  next.took === undefined &&
  last.took === undefined &&
  next.at - last.end <= AGAIN_WITHIN_MS;

/** Notes what the app just did: `at` is when it began, `more.ms` how long it held the app. */
export function noteStep(what: string, more: StepMore = {}, at = performance.now()): void {
  const step: Step = { ...more, at, what, end: at + (more.ms ?? more.took ?? 0), times: 1 };
  const last = kept.at(-1);
  if (again(last, step)) kept[kept.length - 1] = joined(last, step);
  else kept.push(step);
  // Half goes at once, so a full recording is not shifted at every step.
  if (kept.length > MOST_KEPT) kept = kept.slice(MOST_KEPT / 2);
}

/** Runs `run`, noted as `what` with how long it held the app. */
export function timed<T>(what: string, run: () => T, more?: (result: T) => StepMore): T {
  const at = performance.now();
  const result = run();
  noteStep(what, { ...more?.(result), ms: performance.now() - at }, at);
  return result;
}

/** Where the person is from now on: each event told says so. A null chat: none on the screen. */
export function notePlace(now: { readonly screen?: string; readonly chat?: string | null }): void {
  const chat = now.chat === undefined ? place.chat : (now.chat ?? undefined);
  const screen = now.screen ?? place.screen;
  place = {
    ...(screen === undefined ? {} : { screen: screen.slice(0, 40) }),
    ...(chat === undefined ? {} : { chat: chat.slice(0, 64) }),
  };
}

/**
 * What tells most stays when a recording is too long: what the person did and what became of the link, the pings beside
 * it, the quick ones too (they say it was not the network), then what held the app or was waited for.
 */
const weight = (step: Step): number =>
  (step.ms === undefined && step.took === undefined) || /^(ping|waiting for ping)/.test(step.what)
    ? Number.MAX_SAFE_INTEGER
    : 10 * (step.ms ?? 0) + (step.took ?? 0);

/** The recording from a few seconds before `from` to `until`, its times from `from`. `waiting`: steps not over yet. */
export function stepsAround(
  from: number,
  until = performance.now(),
  waiting: readonly { readonly what: string; readonly at: number; readonly call?: string }[] = [],
): MomentStep[] {
  const near: Step[] = [];
  for (const step of kept) {
    if (step.end < from - BEFORE_MS || step.at > until) continue;
    const last = near.at(-1);
    if (again(last, step)) near[near.length - 1] = joined(last, step);
    else near.push(step);
  }
  for (const one of waiting)
    near.push({
      at: one.at,
      what: `waiting for ${one.what}`,
      end: until,
      times: 1,
      took: until - one.at,
      ...(one.call === undefined ? {} : { call: one.call }),
    });
  const told =
    near.length <= MOST_MOMENT_STEPS
      ? near
      : [...near].sort((a, b) => weight(b) - weight(a)).slice(0, MOST_MOMENT_STEPS);
  return told
    .sort((a, b) => a.at - b.at)
    .map(({ at, what, ms, took, kb, n, times, call }) => ({
      at: Math.round(at - from),
      what: what.slice(0, 120),
      ...(ms === undefined ? {} : { ms: Math.round(ms) }),
      ...(took === undefined ? {} : { took: Math.round(took) }),
      ...(kb === undefined ? {} : { kb: Math.round(kb * 10) / 10 }),
      ...(n === undefined ? {} : { n: Math.round(n) }),
      ...(times === 1 ? {} : { times }),
      ...(call === undefined ? {} : { call }),
    }));
}

/** An event that began at `from`, with when and where it was, and past its line, what the app did around it. */
export function recorded(
  event: DeviceEvent,
  from: number,
  waiting?: Parameters<typeof stepsAround>[2],
): DeviceEvent {
  const now = performance.now();
  return {
    ...place,
    at: Math.round(Date.now() - (now - from)),
    ...event,
    ...(pastLine(event) ? { steps: stepsAround(from, now, waiting) } : {}),
  };
}
