import type { DeviceEvent } from "@omp-app/contracts";
import { describe, expect, it } from "vitest";
import { LEFT_QUIETLY_MS, waitOnShow, waitProbe, waitsInFront } from "./waits";

function clock() {
  let now = 1_000;
  const events: DeviceEvent[] = [];
  const client = { noteEvent: (event: DeviceEvent) => void events.push(event) };
  const tick = (ms: number): void => {
    now += ms;
  };
  return { client, events, now: () => now, tick };
}

describe("a wait the person sees", () => {
  it("is told once, with how long it showed waiting, when its content shows", () => {
    const { client, events, now, tick } = clock();
    const probe = waitProbe(client, "usage:this-chat", "usage", now);
    tick(8_200);
    probe.shown();
    probe.shown();
    probe.left();
    expect(events).toEqual([{ type: "wait", name: "usage:this-chat", ms: 8_200, screen: "usage" }]);
  });

  it("left before it showed is told as left, unless it was only passed through", () => {
    const { client, events, now, tick } = clock();
    const passed = waitProbe(client, "jobs", undefined, now);
    tick(LEFT_QUIETLY_MS - 1);
    passed.left();
    const waited = waitProbe(client, "jobs", undefined, now);
    tick(20_000);
    waited.left();
    waited.shown();
    expect(events).toEqual([{ type: "wait", name: "jobs (left)", ms: 20_000 }]);
  });

  it("ends for them as the app leaves the front, and is a new wait if it is still there when they come back", () => {
    const { client, events, now, tick } = clock();
    const wait = waitOnShow(client, "jobs: list", "jobs", now);
    tick(4_000);
    waitsInFront(false);
    expect(events).toEqual([
      { type: "wait", name: "jobs: list (left)", ms: 4_000, screen: "jobs" },
    ]);
    tick(60_000);
    waitsInFront(true);
    tick(700);
    wait.shown();
    expect(events.slice(1)).toEqual([
      { type: "wait", name: "jobs: list", ms: 700, screen: "jobs" },
    ]);
    // Over: a later trip away says nothing of it.
    waitsInFront(false);
    waitsInFront(true);
    expect(events).toHaveLength(2);
  });

  it("that ended with nothing new to see is not told", () => {
    const { client, events, now, tick } = clock();
    const wait = waitOnShow(client, "chat: newest messages", "chat", now);
    tick(1_400);
    wait.nothing();
    wait.shown();
    waitsInFront(false);
    expect(events).toEqual([]);
  });

  it("for what came while they were away is nobody's wait", () => {
    const { client, events, now, tick } = clock();
    const wait = waitOnShow(client, "jobs: list", "jobs", now);
    tick(200);
    waitsInFront(false);
    tick(30_000);
    wait.shown();
    waitsInFront(true);
    expect(events).toEqual([]);
  });
});
