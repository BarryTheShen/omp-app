import { describe, expect, test } from "bun:test";
import { type StatusChange, StatusPort, type StreamKey, streamKey } from "@omp-app/contracts";
import { EventReplayHub } from "../../replay";
import { createStatusRuntime, type StatusSection, type StatusTimer } from "./status";

/** Intervals the test runs by hand. */
function handTimer() {
  const intervals = new Map<number, () => void>();
  let next = 0;
  const timer: StatusTimer = {
    setInterval: (run) => {
      intervals.set(++next, run);
      return next;
    },
    clearInterval: (handle) => intervals.delete(handle as number),
  };
  const tick = (): void => {
    for (const run of [...intervals.values()]) run();
  };
  return { timer, tick, count: () => intervals.size };
}

const ticks = async (count = 5) => {
  for (let at = 0; at < count; at += 1) await new Promise((resolve) => setImmediate(resolve));
};

function hub(sections: StatusSection[]) {
  const replay = new EventReplayHub();
  const time = handTimer();
  const runtime = createStatusRuntime({
    sections,
    publish: (stream, payload, part) => replay.publish(stream, payload, part),
    latestSeq: (stream) => replay.latestSeq(stream),
    registerStreamActivity: (prefix, listener) => replay.registerStreamActivity(prefix, listener),
    timer: time.timer,
  });
  const read = (scope: string) =>
    runtime.registration.handlers.read?.({ scope }, undefined as never) as Promise<{
      sections: Record<string, unknown>;
      seq: number;
    }>;
  const follow = (scope: string) => {
    const seen: StatusChange[] = [];
    const stop = replay.subscribe(
      streamKey(StatusPort.name, "changed", scope) as StreamKey,
      (frame) => seen.push(frame.payload as StatusChange),
    );
    return { seen, stop };
  };
  return { replay, time, read, follow, runtime };
}

describe("the status hub", () => {
  test("a change in the very moment a read ends is read too", async () => {
    // The moment is a few steps of the event loop's inner queue wide: each step after the read is tried.
    for (let step = 0; step < 12; step += 1) {
      let title = "old";
      let changed = (): void => undefined;
      const { follow } = hub([
        {
          name: "title",
          scope: "app",
          read: async () => title,
          watch: (_thread, listener) => {
            changed = listener;
            return () => undefined;
          },
        },
      ]);
      const page = follow("app");
      for (let at = 0; at < step; at += 1) await null;
      title = "new";
      changed();
      await ticks();
      expect({ step, seen: page.seen.at(-1) }).toEqual({
        step,
        seen: { section: "title", value: "new" },
      });
    }
  });

  test("a chat's section is read only while its stream is followed, and sent only when it changed", async () => {
    const reads: (string | null)[] = [];
    let jobs = ["build"];
    const { time, follow } = hub([
      {
        name: "jobs",
        scope: "chat",
        read: async (threadId) => {
          reads.push(threadId);
          return { jobs };
        },
      },
    ]);
    await ticks();
    expect(reads).toEqual([]);
    const page = follow("chat:t1");
    await ticks();
    // Read at once, sent as the stream's first event.
    expect(page.seen).toEqual([{ section: "jobs", value: { jobs: ["build"] } }]);
    expect(reads).toEqual(["t1"]);
    // Unchanged: read each second, nothing sent.
    time.tick();
    time.tick();
    await ticks();
    expect(reads).toHaveLength(3);
    expect(page.seen).toHaveLength(1);
    jobs = ["build", "test"];
    time.tick();
    await ticks();
    expect(page.seen.at(-1)).toEqual({ section: "jobs", value: { jobs: ["build", "test"] } });
    // The last follower gone: no more reads.
    page.stop();
    expect(time.count()).toBe(0);
  });

  test("a read beside the subscribe gets what was sent and the seq to go on from; a reconnect resumes without reading", async () => {
    let value = 1;
    const { replay, read, follow } = hub([
      { name: "stats", scope: "chat", read: async () => ({ value }) },
      { name: "running", scope: "app", read: async () => ["a"] },
    ]);
    const page = follow("chat:t1");
    const first = await read("chat:t1");
    expect(first).toEqual({ sections: { stats: { value: 1 } }, seq: 1 });
    value = 2;
    // A change while the page was away: its resume from seq 1 brings it, and nothing else.
    const stream = streamKey(StatusPort.name, "changed", "chat:t1") as StreamKey;
    replay.publish(stream, { section: "stats", value: { value: 2 } });
    const resumed = replay.replay(stream, first.seq);
    if ("error" in resumed) throw new Error("no replay");
    expect(resumed.frames.map((frame) => frame.payload)).toEqual([
      { section: "stats", value: { value: 2 } },
    ]);
    page.stop();
  });

  test("a read begun before the scope was followed is older than what its stream brought meanwhile", async () => {
    let agents = ["net"];
    const waits: (() => void)[] = [];
    const { read, follow, replay } = hub([
      {
        name: "agents",
        scope: "app",
        read: async () => {
          const now = agents;
          if (waits.length === 0) await new Promise<void>((goes) => waits.push(goes));
          return now;
        },
      },
    ]);
    const answer = read("app");
    await ticks();
    agents = ["net", "list"];
    const page = follow("app");
    await ticks();
    expect(page.seen.at(-1)).toEqual({ section: "agents", value: ["net", "list"] });
    waits[0]?.();
    const stream = streamKey(StatusPort.name, "changed", "app") as StreamKey;
    expect(await answer).toEqual({ sections: { agents: ["net"] }, seq: 0 });
    expect(replay.latestSeq(stream)).toBe(1);
    page.stop();
  });

  test("a page subscribing from the start gets each section's newest value once, however often the stream was followed again", async () => {
    let todos = ["a"];
    const { replay, follow } = hub([
      { name: "todos", scope: "app", read: async () => todos },
      { name: "running", scope: "app", read: async () => ["chat"] },
    ]);
    // Each reload: the page's link goes, nobody follows, the next follows again and every section is published anew.
    for (let load = 0; load < 3; load += 1) {
      const page = follow("app");
      await ticks();
      page.stop();
    }
    todos = ["a", "b"];
    const page = follow("app");
    await ticks();
    const replayed = replay.replay(streamKey(StatusPort.name, "changed", "app") as StreamKey, 0);
    if ("error" in replayed) throw new Error("no replay");
    expect(replayed.frames.map((frame) => frame.payload)).toEqual([
      { section: "todos", value: ["a", "b"] },
      { section: "running", value: ["chat"] },
    ]);
    page.stop();
  });

  test("Workbench's own scope holds its sections alone, and they are read for no chat", async () => {
    const reads: string[] = [];
    const section = (name: string, scope: StatusSection["scope"]): StatusSection => ({
      name,
      scope,
      read: async (threadId) => {
        reads.push(`${name} ${threadId}`);
        return name;
      },
    });
    const { read, follow } = hub([
      section("todos", "app"),
      section("thread-shares", "threads"),
      section("jobs", "chat"),
    ]);
    const page = follow("threads");
    await ticks();
    expect(page.seen).toEqual([{ section: "thread-shares", value: "thread-shares" }]);
    page.stop();
    expect((await read("app")).sections).toEqual({ todos: "todos" });
    expect((await read("chat:t1")).sections).toEqual({ jobs: "jobs" });
    expect(reads).toEqual(["thread-shares null", "todos null", "jobs t1"]);
  });

  test("a scope nobody follows is read once on asking, with no stream kept going", async () => {
    let reads = 0;
    const { time, read } = hub([
      {
        name: "todos",
        scope: "app",
        read: async () => {
          reads += 1;
          return [];
        },
      },
    ]);
    expect(await read("app")).toEqual({ sections: { todos: [] }, seq: 0 });
    expect(reads).toBe(1);
    expect(time.count()).toBe(0);
  });

  test("a section with its own change signal is read on it, not on a timer, and a slow read is never doubled", async () => {
    let signal: () => void = () => undefined;
    let finish: () => void = () => undefined;
    let reads = 0;
    let count = 0;
    const { time, follow } = hub([
      {
        name: "running",
        scope: "app",
        watch: (_threadId, changed) => {
          signal = changed;
          return () => {
            signal = () => undefined;
          };
        },
        read: () => {
          reads += 1;
          return new Promise((resolve) => {
            finish = () => resolve({ count });
          });
        },
      },
    ]);
    const page = follow("app");
    expect(time.count()).toBe(0);
    // Three changes while the first read is out: one more read after it, not three.
    signal();
    signal();
    signal();
    expect(reads).toBe(1);
    count = 3;
    finish();
    await ticks();
    expect(reads).toBe(2);
    finish();
    await ticks();
    expect(page.seen).toEqual([{ section: "running", value: { count: 3 } }]);
    page.stop();
    signal();
    expect(reads).toBe(2);
  });
});
