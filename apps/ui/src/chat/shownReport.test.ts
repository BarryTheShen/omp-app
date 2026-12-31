import type { AppClient } from "@omp-app/client";
import type { ReadReport, ShownAnswer, ShownReport, ThreadId } from "@omp-app/contracts";
import { expect, test, vi } from "vitest";
import { ShownSaid } from "./shownReport";

const threadId = "chat-1" as ThreadId;

function setUp(where?: ShownAnswer["behind"][number]["where"]) {
  const said: ShownReport[] = [];
  const read: ReadReport[] = [];
  const view = { arrived: 0, drawn: true, live: true, rests: true };
  const catchUp = vi.fn();
  const client = {
    connectionState: "open",
    hasCapability: () => true,
    port: () => ({
      reportRead: async (report: ReadReport): Promise<null> => {
        read.push(report);
        return null;
      },
      reportShown: async (report: ShownReport): Promise<ShownAnswer> => {
        said.push(report);
        return { behind: where === undefined ? [] : [{ threadId, where, by: 3, ms: 20_000 }] };
      },
    }),
  } as unknown as AppClient;
  const shown = new ShownSaid({
    client,
    device: "browser-gecko",
    now: () => (view.live ? { threadId, arrived: view.arrived } : null),
    drawn: () => view.drawn,
    rests: () => view.rests,
    catchUp,
  });
  return { shown, said, read, view, catchUp };
}

test("says the newest event on the screen, which is not the newest that arrived while the view has yet to draw it", async () => {
  const { shown, said, view } = setUp();
  view.arrived = 7;
  shown.note();
  await shown.say();
  view.arrived = 9;
  view.drawn = false;
  await shown.say();
  view.drawn = true;
  await shown.say();
  expect(said.map(({ chats }) => [chats[0]?.shown, chats[0]?.arrived])).toEqual([
    [7, 7],
    [7, 9],
    [9, 9],
  ]);
});

test("a chat that is not live says nothing", async () => {
  const { shown, said, view } = setUp();
  view.live = false;
  await shown.say();
  expect(said).toEqual([]);
});

test("a chat the server finds behind is put right, once a minute at most, but not one whose events are on their way", async () => {
  const lost = setUp("lost");
  await lost.shown.say();
  await lost.shown.say();
  expect(lost.catchUp.mock.calls).toEqual([["lost"]]);
  const slow = setUp("waiting");
  await slow.shown.say();
  expect(slow.catchUp).not.toHaveBeenCalled();
});

test("a device taken out again says nothing before it had the time to draw what came meanwhile", () => {
  vi.useFakeTimers();
  try {
    const { shown, said } = setUp();
    let visible = true;
    const stop = shown.start(() => visible);
    vi.advanceTimersByTime(15_000);
    expect(said).toHaveLength(1);
    // Suspended with the app in front: the clock goes on, the timer does not.
    vi.setSystemTime(Date.now() + 95_000);
    vi.advanceTimersByTime(15_000);
    expect(said).toHaveLength(1);
    vi.advanceTimersByTime(15_000);
    expect(said).toHaveLength(2);
    // Out of sight for one turn: the next one is too early as well.
    visible = false;
    vi.advanceTimersByTime(15_000);
    visible = true;
    vi.advanceTimersByTime(15_000);
    expect(said).toHaveLength(2);
    vi.advanceTimersByTime(15_000);
    expect(said).toHaveLength(3);
    stop();
  } finally {
    vi.useRealTimers();
  }
});

test("a chat at rest that stands before its person for some seconds is read, once for each end of a reply", () => {
  vi.useFakeTimers();
  try {
    const { shown, read, view } = setUp();
    let looks = true;
    const stop = shown.startRead(() => looks);
    // Passed over on the way to another chat.
    view.arrived = 5;
    vi.advanceTimersByTime(2_000);
    looks = false;
    vi.advanceTimersByTime(10_000);
    expect(read).toEqual([]);
    looks = true;
    vi.advanceTimersByTime(20_000);
    expect(read).toEqual([{ threadId, shown: 5 }]);
    // A reply is written, and ends out of the reader's sight.
    view.rests = false;
    view.arrived = 9;
    vi.advanceTimersByTime(10_000);
    looks = false;
    view.rests = true;
    vi.advanceTimersByTime(10_000);
    expect(read).toHaveLength(1);
    looks = true;
    vi.advanceTimersByTime(20_000);
    expect(read).toEqual([
      { threadId, shown: 5 },
      { threadId, shown: 9 },
    ]);
    stop();
  } finally {
    vi.useRealTimers();
  }
});
