import type { DeviceEvent } from "@omp-app/contracts";
import { describe, expect, it } from "vitest";
import { LEFT_QUIETLY_MS, waitProbe } from "./waits";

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
});
