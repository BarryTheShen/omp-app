import { expect, test } from "bun:test";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import { type Done, Waiting } from "./waiting";

/** A chat whose omp does as a test says: what it has in its queue, and how it was done with each message. */
function chat() {
  const omp = {
    paused: true,
    streams: false,
    queue: [] as string[],
    started: [] as string[],
    /** What `done` of each message answered: whether it waits on. */
    done: new Map<string, (how: Done) => boolean>(),
  };
  const waiting = new Waiting({
    paused: () => omp.paused,
    pause: () => {
      omp.paused = true;
    },
    streams: () => omp.streams,
    queued: ({ text }) => omp.queue.includes(text),
    takeQueued: ({ text }) => {
      const had = omp.queue.includes(text);
      omp.queue = omp.queue.filter((each) => each !== text);
      return had;
    },
    changed: () => undefined,
  });
  const add = (text: string, begins: () => void = () => undefined) =>
    waiting.add({
      text,
      queue: "steering",
      start: async (done) => {
        omp.started.push(text);
        omp.done.set(text, done);
        if (omp.streams) omp.queue.push(text);
        else begins();
      },
      taken: () => undefined,
    });
  const shown = () =>
    waiting.with({ steering: [...omp.queue], followUp: [], liveSteered: 0 }).steering;
  const done = (text: string, how: Done) => omp.done.get(text)?.(how);
  const goOn = () => {
    omp.paused = false;
    return waiting.goOn();
  };
  return { omp, waiting, add, shown, done, goOn };
}

const theirs = { type: "message_start", message: { role: "user" } } as AgentSessionEvent;

test("one that omp refuses waits on, those in omp's queue behind it too, in their order and in a paused chat", async () => {
  const { omp, add, shown, done, goOn } = chat();
  const begins = () => {
    omp.streams = true;
  };
  for (const text of ["one", "two", "three"]) add(text, begins);
  await goOn();
  expect(omp.queue).toEqual(["two", "three"]);
  // The person takes one back meanwhile: it does not return.
  omp.queue = ["three"];
  omp.streams = false;
  expect(done("one", "refused")).toBe(true);
  expect([shown(), omp.queue, omp.paused]).toEqual([["one", "three"], [], true]);

  await goOn();
  expect(omp.started).toEqual(["one", "two", "three", "one", "three"]);
});

test("one that the chat shows, or that a run took into its queue, waits no longer", async () => {
  const { omp, waiting, add, shown, done, goOn } = chat();
  add("one");
  await goOn();
  expect(shown()).toEqual(["one"]);
  waiting.observe(theirs);
  expect(shown()).toEqual([]);
  expect(done("one", "done")).toBe(false);

  omp.paused = true;
  add("two", () => omp.queue.push("two"));
  await goOn();
  expect(done("two", "done")).toBe(false);
  expect([shown(), omp.paused]).toEqual([["two"], false]);
});

test("a command that takes its time goes before the next message, again after a refusal, and is no message that waits", async () => {
  const { omp, waiting, add, shown, done, goOn } = chat();
  add("/slow");
  add("then this");
  void goOn();
  await Bun.sleep(1);
  expect(done("/slow", "refused")).toBe(true);
  await Bun.sleep(1);
  void goOn();
  await Bun.sleep(1);
  expect(omp.started).toEqual(["/slow", "/slow"]);
  expect(done("/slow", "answered")).toBe(false);
  await Bun.sleep(1);
  expect(omp.started).toEqual(["/slow", "/slow", "then this"]);
  expect([shown(), waiting.size, omp.paused]).toEqual([["then this"], 1, false]);
});

test("a stop gives back the one whose turn had begun, unless the chat came to show it", async () => {
  for (const shows of [false, true]) {
    const { omp, waiting, add, done, goOn } = chat();
    add("one");
    await goOn();
    expect(waiting.clear()).toEqual({ steering: [], followUp: [] });
    if (shows) waiting.observe(theirs);
    expect(done("one", "done")).toBe(false);
    expect(waiting.stopped().map(({ text }) => text)).toEqual(shows ? [] : ["one"]);
    expect([waiting.size, omp.paused]).toEqual([0, false]);
  }
});
