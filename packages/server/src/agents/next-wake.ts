import type { AgentNext, AgentWake } from "@omp-app/contracts";

type TimeWake = Extract<AgentWake, { kind: "time" }>;

const DAY_MS = 86_400_000;
const clocks = new Map<string, Intl.DateTimeFormat>();

/** What a wall clock in `zone` shows at `at`, read as if it were UTC. */
function wallAt(at: number, zone: string): number {
  let clock = clocks.get(zone);
  if (clock === undefined) {
    clock = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    clocks.set(zone, clock);
  }
  const part: Record<string, number> = {};
  for (const { type, value } of clock.formatToParts(at)) part[type] = Number(value);
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0 } = part;
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

/** When a clock in `zone` shows `wall`; for a time it skips (an hour lost to summer time), as much later. */
function momentOf(wall: number, zone: string): number {
  // The zone's distance from UTC near that time, looked at from both sides of a change that day.
  const offsets = [wall - DAY_MS, wall + DAY_MS].map((near) => wallAt(near, zone) - near);
  const moments = offsets.map((offset) => wall - offset);
  return moments.find((at) => wallAt(at, zone) === wall) ?? Math.max(...moments);
}

/** Whether this computer knows the zone. */
export function isZone(zone: string): boolean {
  try {
    wallAt(0, zone);
    return true;
  } catch {
    return false;
  }
}

/** The next time after `after` (epoch ms) that a wake for a set time comes. */
export function nextAt(wake: Pick<TimeWake, "days" | "at" | "zone">, after: number): number {
  const [hour = 0, minute = 0] = wake.at.split(":").map(Number);
  const today = wallAt(after, wake.zone);
  const midnight = today - (((today % DAY_MS) + DAY_MS) % DAY_MS);
  for (let days = 0; days <= 8; days += 1) {
    const wall = midnight + days * DAY_MS + (hour * 60 + minute) * 60_000;
    if (!wake.days.includes(new Date(wall).getUTCDay())) continue;
    const at = momentOf(wall, wake.zone);
    if (at > after) return at;
  }
  throw new Error("a wake for a set time names no day");
}

/** What wakes an agent next: the first of its set times, else the first other wake that is on; null: only the person. */
export function nextWake(wakes: readonly AgentWake[], now: number): AgentNext | null {
  const on = wakes.filter((wake) => wake.on);
  const times = on.filter((wake) => wake.kind === "time").map((wake) => nextAt(wake, now));
  if (times.length > 0) return { kind: "time", at: Math.min(...times) };
  const other = on.find((wake) => wake.kind !== "time");
  return other === undefined ? null : { kind: other.kind, at: null };
}
