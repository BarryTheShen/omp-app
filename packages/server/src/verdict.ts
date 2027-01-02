/**
 * Whose a slow moment was: the server's, the app's or the network's, and often more than one of them (Dec 22). An app
 * tells each moment with what it did around it (`DeviceEvent.steps`): its calls and how long each waited, pings beside
 * its link, and what held it. The server adds how long it worked on those calls. What is left of a wait is the
 * network's when the pings beside it waited too, and the app's own design when they came straight back: data ahead of
 * the answer on the one link, or too many round trips.
 */
import { type DeviceEvent, type MomentStep, NOTICED, pastLine } from "@omp-app/contracts";

export type Blame = "network" | "server" | "design" | "app" | "unexplained";

export interface Verdict {
  readonly blame: Blame;
  /** What it rests on, in words. */
  readonly why: string;
  /** How much of the moment was whose, in ms (waits only). */
  readonly parts?: Readonly<Partial<Record<Blame, number>>>;
}

/** What the server did for a call of the app: how long it worked on it, and the answer's bytes on the wire. */
export type CallOf = (
  call: string,
  kind: string,
) => { readonly serverMs: number; readonly bytes: number } | undefined;

/** A ping beside the link this slow says the network is: about three round trips across the world. */
const SLOW_PING_MS = 800;
/** A hold is explained when its recorded steps cover this much of it. */
const EXPLAINED_SHARE = 0.4;
/** Nobody at the app: a shorter hold goes by unseen. */
const UNTOUCHED_MS = 500;
const HAND = /^(tap|types|scrolls|finger scrolls|click )/;

const seconds = (ms: number): string => `${(ms / 1000).toFixed(ms < 9_950 ? 1 : 0)} s`;
const span = (ms: number): string => (ms < 1_000 ? `${Math.round(ms)} ms` : seconds(ms));

/** What a step did, without its first word, for a call: `answer A0.threads.list` → `A0.threads.list`. */
const calls = (step: MomentStep): string => step.what.replace(/^(answer|waiting for) /, "");
const isAnswer = (step: MomentStep): boolean => step.what.startsWith("answer ");
const isWaiting = (step: MomentStep): boolean =>
  step.what.startsWith("waiting for ") && step.what !== "waiting for ping";

/**
 * The pings that tell of the moment: those on their way during it, else the last ones before it. One not back yet counts
 * as soon as it is late; before that it tells nothing.
 */
function pingsOf(steps: readonly MomentStep[], total: number): MomentStep[] {
  const pings = steps.filter(
    (step) =>
      step.what === "ping" ||
      step.what === "ping lost" ||
      (step.what === "waiting for ping" && (step.took ?? 0) >= SLOW_PING_MS),
  );
  const during = pings.filter((ping) => ping.at <= total && ping.at + (ping.took ?? 0) >= 0);
  return during.length > 0 ? during : pings.filter((ping) => ping.at >= -2_000 && ping.at < 0);
}

/** How long a step held the app within the moment. */
function heldWithin(step: MomentStep, total: number): number {
  const ms = step.ms ?? 0;
  if (ms === 0) return 0;
  // An answer's hold is at its end, when it came; any other step's at its start.
  const start = isAnswer(step) ? step.at + (step.took ?? 0) : step.at;
  return Math.max(0, Math.min(total, start + ms) - Math.max(0, start));
}

/** The steps that held the app longest within the moment, longest first. */
function holds(steps: readonly MomentStep[], total: number): { what: string; ms: number }[] {
  const byName = new Map<string, number>();
  for (const step of steps) {
    const ms = heldWithin(step, total);
    if (ms <= 0) continue;
    const name = isAnswer(step) ? `reading ${calls(step)}` : step.what;
    byName.set(name, (byName.get(name) ?? 0) + ms);
  }
  return [...byName].map(([what, ms]) => ({ what, ms })).sort((a, b) => b.ms - a.ms);
}

const named = (some: readonly { what: string; ms: number }[]): string =>
  some
    .slice(0, 3)
    .map(({ what, ms }) => `${what} ${span(ms)}`)
    .join(", ");

/** How long the link was down within the moment. */
function offlineWithin(steps: readonly MomentStep[], total: number): number {
  let down: number | undefined;
  let sum = 0;
  for (const step of steps) {
    if (!step.what.startsWith("link ")) continue;
    if (step.what === "link open") {
      if (down !== undefined) sum += Math.max(0, Math.min(total, step.at) - Math.max(0, down));
      // The recording begins with the link coming back: it was down before.
      else sum += Math.max(0, Math.min(total, step.at));
      down = undefined;
    } else down ??= step.at;
  }
  return down === undefined ? sum : sum + Math.max(0, total - Math.max(0, down));
}

/** The answer a wait ended with: of those that came as it ended, the one waited for longest; else a call still out. */
function waitedOn(steps: readonly MomentStep[], total: number): MomentStep | undefined {
  const near = Math.max(400, total * 0.15);
  const within = (step: MomentStep): number =>
    Math.max(0, Math.min(total, step.at + (step.took ?? 0)) - Math.max(0, step.at));
  const longest = (some: readonly MomentStep[]): MomentStep | undefined =>
    [...some].sort((a, b) => within(b) - within(a))[0];
  const came = steps.filter((step) => {
    const at = step.at + (step.took ?? 0);
    return isAnswer(step) && at <= total + 50 && at >= total - near;
  });
  return longest(came) ?? longest(steps.filter(isWaiting)) ?? longest(steps.filter(isAnswer));
}

function waitVerdict(event: DeviceEvent, steps: readonly MomentStep[], callOf: CallOf): Verdict {
  const total = event.ms ?? 0;
  const held = holds(steps, total);
  const app = Math.min(
    total,
    held.reduce((sum, one) => sum + one.ms, 0),
  );
  const offline = Math.min(total - app, offlineWithin(steps, total));
  const main = waitedOn(steps, total);
  const known = main?.call === undefined ? undefined : callOf(main.call, calls(main));
  const server = Math.min(Math.max(0, total - app - offline), known?.serverMs ?? 0);
  const rest = Math.max(0, total - app - offline - server);
  const pings = pingsOf(steps, total);
  const lost = pings.filter((ping) => ping.what === "ping lost").length;
  const took = pings
    .filter((ping) => ping.what !== "ping lost")
    .map((ping) => ping.took ?? 0)
    .sort((a, b) => a - b);
  const typical = took[(took.length - 1) >> 1];
  const slowNet = lost > 0 || (typical !== undefined && typical >= SLOW_PING_MS);
  const said = pings.length > 0;
  const parts: Partial<Record<Blame, number>> = {};
  const add = (blame: Blame, ms: number): void => {
    if (ms > 0) parts[blame] = (parts[blame] ?? 0) + Math.round(ms);
  };
  add("app", app);
  add("server", server);
  add("network", offline);
  add(!said ? "unexplained" : slowNet ? "network" : "design", rest);
  const blame = (Object.entries(parts) as [Blame, number][]).sort((a, b) => b[1] - a[1])[0]?.[0];
  const ping = !said
    ? "no ping beside it"
    : [
        ...(typical === undefined ? [] : [`a ping beside it took ${span(typical)}`]),
        ...(lost === 0 ? [] : [`${lost} of ${pings.length} pings lost`]),
      ].join(", ");
  const size = (main?.kb ?? 0) < 1 ? "" : ` (${Math.round(main?.kb ?? 0)} KB)`;
  const on = main === undefined ? "" : `${calls(main)}${size}`;
  const words: Record<Blame, string> = {
    network: [
      ...(offline > 0 ? [`the link was down ${span(offline)}`] : []),
      ...(slowNet ? [ping] : []),
      ...(on === "" ? [] : [`waited for ${on}`]),
    ].join("; "),
    server: `the server worked ${span(server)} on ${on}`,
    design: `waited for ${on === "" ? "the link" : on} while ${ping}`,
    app: `the app was busy with ${named(held)}`,
    unexplained: `${ping}${on === "" ? "" : `, waited for ${on}`}`,
  };
  const whose = blame ?? "unexplained";
  return { blame: whose, why: words[whose], parts };
}

/** What stood out just before something moved by itself: what landed, then what was drawn. */
function movedBy(steps: readonly MomentStep[]): string {
  const near = steps.filter((step) => step.at >= -1_000 && step.at <= 600);
  const landed = near.filter((step) => / landed$|^link |^screen |^keyboard /.test(step.what));
  const drawn = near
    .filter((step) => step.what.startsWith("drew ") || step.what.startsWith("news "))
    .sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0));
  return [...landed, ...drawn]
    .slice(0, 3)
    .map((step) => `${step.what}${step.n === undefined ? "" : ` (${step.n})`}`)
    .join(", ");
}

/** Whose an event past its line was. */
export function verdictOf(event: DeviceEvent, callOf: CallOf): Verdict {
  const steps = event.steps ?? [];
  if (event.type === "wait" && steps.length > 0) return waitVerdict(event, steps, callOf);
  if (event.type === "jump") {
    const why = movedBy(steps);
    return { blame: "app", why: why === "" ? "nothing was recorded at that time" : `as ${why}` };
  }
  if (event.type === "misfit") return { blame: "app", why: "it did not fit" };
  const total = event.ms ?? event.worstMs ?? 0;
  const held = holds(steps, event.type === "typing" ? 60_000 : total);
  const sum = held.reduce((all, one) => all + one.ms, 0);
  if (event.type === "crash" || event.type === "rage-click" || event.type === "dead-click") {
    const waits = steps.filter(
      (step) => isWaiting(step) || (isAnswer(step) && (step.took ?? 0) > 1_000),
    );
    return {
      blame: "app",
      why:
        waits.length === 0
          ? (event.name ?? "")
          : `${event.name ?? ""}, while waiting for ${[...new Set(waits.map(calls))].slice(0, 2).join(", ")}`,
    };
  }
  const covered = event.type === "scroll" ? (event.worstMs ?? 0) : total;
  if (sum >= EXPLAINED_SHARE * covered && sum > 0) return { blame: "app", why: named(held) };
  const where = Array.isArray(event.where) ? event.where.slice(0, 3).join(" < ") : event.where;
  if (where !== undefined && where !== "") return { blame: "app", why: `at ${where}` };
  return {
    blame: "unexplained",
    why:
      held.length === 0
        ? "the recording shows no cause"
        : `the recording shows only ${named(held)}`,
  };
}

/**
 * Whether the person could notice it: past its line, and a hold only with their hand on the app then or just before, or
 * long enough to see whatever they do.
 */
export function noticed(event: DeviceEvent): boolean {
  if (!pastLine(event)) return false;
  if (event.type !== "hitch" || event.steps === undefined) return true;
  const ms = event.ms ?? 0;
  if (ms >= UNTOUCHED_MS) return true;
  return event.steps.some(
    (step) =>
      HAND.test(step.what) && step.at > -NOTICED.hitchMs * 3 && step.at < ms + NOTICED.hitchMs,
  );
}
