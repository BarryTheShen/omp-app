import { expect, spyOn, test } from "bun:test";
import type { Agent, AgentId, AgentWake } from "@omp-app/contracts";
import { Alarms, rung } from "./alarms";

const HOUR = 60 * 60_000;
const time = (id: string, at: string, on = true): AgentWake => ({
  id,
  on,
  text: "Look",
  kind: "time",
  days: [0, 1, 2, 3, 4, 5, 6],
  at,
  zone: "UTC",
});
const agent = (id: string, change: Partial<Agent> = {}): Agent => ({
  id: id as AgentId,
  name: id,
  about: "",
  brief: "",
  model: null,
  on: true,
  wakes: [time("w", "09:00")],
  can: { tools: [], reads: [], writes: [], hosts: [] },
  jobsADay: 8,
  dollarsAWeek: null,
  createdAt: 0,
  updatedAt: 0,
  ...change,
});
const at = (iso: string) => Date.parse(iso);

test("a set time that came rings once, and none that is off or of an agent that is off", () => {
  const agents = [
    agent("a"),
    agent("b", { on: false }),
    agent("c", { wakes: [time("w", "09:00", false), time("x", "09:30")] }),
  ];
  const came = (since: string, now: string) =>
    rung(agents, at(since), at(now)).map((ring) => `${ring.agent.id}/${ring.wake.id}`);
  expect(came("2026-12-28T08:59:00Z", "2026-12-28T09:00:00Z")).toEqual(["a/w"]);
  expect(came("2026-12-28T09:00:00Z", "2026-12-28T09:29:59Z")).toEqual([]);
  expect(came("2026-12-28T09:00:00Z", "2026-12-28T09:30:00Z")).toEqual(["c/x"]);
});

test("a time that had passed already when the person set it waits for the next day", () => {
  const set = [agent("a", { updatedAt: at("2026-12-28T09:05:00Z") })];
  expect(rung(set, at("2026-12-28T08:58:00Z"), at("2026-12-28T09:06:00Z"))).toEqual([]);
  expect(rung(set, at("2026-12-28T09:06:00Z"), at("2026-12-29T09:00:00Z"))).toHaveLength(1);
});

test("a server that was off gives the job once for all the times it missed, and none that is half a day old", () => {
  const every = [agent("a", { wakes: [time("w", "09:00")] })];
  const missed = rung(every, at("2026-12-25T10:00:00Z"), at("2026-12-28T12:00:00Z"));
  expect(missed.map((ring) => ring.at)).toEqual([at("2026-12-28T09:00:00Z")]);
  expect(rung(every, at("2026-12-28T08:00:00Z"), at("2026-12-28T21:30:00Z"))).toEqual([]);
});

test("it goes on from where the last server looked, and keeps how far it came", async () => {
  let now = at("2026-12-28T08:00:00Z");
  let kept: number | null = now;
  const rings: string[] = [];
  const agents = [agent("a")];
  const alarms = () =>
    new Alarms({
      now: () => now,
      agents: () => agents,
      lookedUntil: async () => kept,
      keepLookedUntil: async (until) => {
        kept = until;
      },
      ring: async (_agent, wake, when) => {
        rings.push(`${wake.id}@${new Date(when).toISOString().slice(11, 16)}`);
      },
      onProblem: () => undefined,
    });
  const first = alarms();
  await first.start();
  expect(rings).toEqual([]);
  first.close();

  now += 2 * HOUR;
  const second = alarms();
  await second.start();
  await second.look();
  expect(rings).toEqual(["w@09:00"]);
  expect(kept).toBe(now);
  second.close();
});

test("a job that could not be given, as on a full disk, is given a minute later and not without a break", async () => {
  const now = at("2026-12-28T09:00:30Z");
  const timers = spyOn(globalThis, "setTimeout");
  try {
    const alarms = new Alarms({
      now: () => now,
      agents: () => [agent("a")],
      lookedUntil: async () => at("2026-12-28T08:59:00Z"),
      keepLookedUntil: async () => undefined,
      ring: () => Promise.reject(new Error("no space left on device")),
      onProblem: () => undefined,
    });
    await alarms.start();
    alarms.close();
    expect(timers.mock.calls.map(([, ms]) => ms)).toEqual([60_000]);
  } finally {
    timers.mockRestore();
  }
});
