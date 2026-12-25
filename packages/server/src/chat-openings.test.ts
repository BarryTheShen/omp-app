import { expect, test } from "bun:test";
import {
  CapabilityMap,
  chatSessionEventStream,
  definePort,
  type ServerFrame,
  type StreamKey,
  ThreadId,
  WelcomeFrame,
} from "@omp-app/contracts";
import { z } from "zod";
import { chatAnswersInOrder } from "./answer-order";
import { Dispatcher } from "./dispatcher";
import { PacedLink } from "./paced-link";
import { createPortRegistry } from "./registry/ports";
import { EventReplayHub } from "./replay";

const FILE = "/sessions/chat-1.jsonl";
const EVENTS = chatSessionEventStream(ThreadId.parse("chat-1"));

/** The two ports a page opens a chat with, as far as the order of their answers goes. */
const Chat = definePort({
  name: "A0.chatSession",
  methods: {
    open: { args: z.object({ threadId: z.string() }), result: z.string() },
    request: { args: z.object({ threadId: z.string() }), result: z.string() },
  },
  events: { event: { payload: z.object({ text: z.string() }) } },
});
const Files = definePort({
  name: "A1.sessionFileStore",
  methods: {
    readEntryWindow: { args: z.object({ sessionFile: z.string() }), result: z.string() },
  },
  events: {},
});

/**
 * A client's connection over a link that takes 24 KB at a time, to a server that holds 40 events (80 KB) of a running
 * turn. `out` is what went to the link, in order; `arrives` says that all of it so far has got there.
 */
function connection(readMs = 20) {
  const replay = new EventReplayHub();
  for (let at = 1; at <= 40; at += 1) replay.publish(EVENTS, { text: "x".repeat(2_000) });
  let reads = 0;
  const dispatcher = new Dispatcher({
    registry: createPortRegistry([
      { port: Chat, handlers: { open: async () => "opened", request: async () => "state" } },
      {
        port: Files,
        handlers: {
          readEntryWindow: async () => {
            await Bun.sleep(readMs);
            reads += 1;
            return `window ${reads}`;
          },
        },
      },
    ]),
    replay,
    welcome: WelcomeFrame.parse({
      type: "welcome",
      protocol: "omp-app/1",
      instanceId: "instance-1",
      serverVersion: "test",
      omp: null,
      capabilities: CapabilityMap.parse({}),
    }),
    answerOrder: chatAnswersInOrder(() => FILE as never),
  });
  const out: string[] = [];
  const pings: string[] = [];
  const link = new PacedLink({
    write: (frame: ServerFrame) => {
      if (frame.type === "event") out.push(`event ${frame.seq}`);
      if (frame.type === "result") out.push(frame.ok ? JSON.stringify(frame.value) : "error");
      return JSON.stringify(frame).length;
    },
    ping: (id) => pings.push(id),
  });
  const session = dispatcher.open({
    id: "connection-1",
    send: (frame, after) => link.send(frame, after),
    follows: (stream, seq) => link.follows(stream, seq),
    drop: (stream) => link.drop(stream),
    hold: (stream) => link.hold(stream),
    release: (stream) => link.release(stream),
    close: () => undefined,
  });
  const send = (frame: object): void => session.receive(JSON.stringify(frame));
  send({ type: "hello", protocols: ["omp-app/1"], client: { name: "test", version: "1" } });
  let calls = 0;
  const call = (port: string, method: string, args: object): void => {
    calls += 1;
    send({ type: "call", id: `call-${calls}`, port, method, args });
  };
  return {
    out,
    publish: (text: string) => replay.publish(EVENTS, { text }),
    open: () => call("A0.chatSession", "open", { threadId: "chat-1" }),
    state: () => call("A0.chatSession", "request", { threadId: "chat-1" }),
    window: () => call("A1.sessionFileStore", "readEntryWindow", { sessionFile: FILE }),
    follow: (afterSeq = 0) =>
      send({ type: "subscribe", id: "follow", stream: EVENTS satisfies StreamKey, afterSeq }),
    arrives: () => {
      while (pings.length > 0) link.pong(pings.shift() as string);
    },
  };
}

const answers = (out: readonly string[]) => out.filter((each) => !each.startsWith("event"));

test("a chat's answers go before the events of its running turn, whichever way a page asks for them", async () => {
  for (const order of [
    ["open", "window", "follow", "state"],
    ["open", "follow", "state", "window"],
  ] as const) {
    const page = connection();
    for (const each of order) page[each]();
    await Bun.sleep(60);
    page.arrives();
    expect(page.out.slice(0, 3)).toEqual(['"opened"', '"state"', '"window 1"']);
    expect(page.out.slice(3)).toEqual([
      ...Array.from({ length: 40 }, (_, at) => `event ${at + 1}`),
      JSON.stringify({ stream: EVENTS }),
    ]);
  }
});

test("once it is open, its answers keep their place among its events again", async () => {
  const page = connection(0);
  page.open();
  page.window();
  page.follow();
  await Bun.sleep(20);
  page.state();
  page.window();
  page.publish("said since");
  await Bun.sleep(20);
  // The link is full of the turn's events: what was asked for since waits behind them.
  expect(answers(page.out)).toEqual(['"opened"', '"window 1"']);
  page.arrives();
  expect(page.out.at(-4)).toBe(JSON.stringify({ stream: EVENTS }));
  expect(page.out.slice(-3).toSorted()).toEqual(['"state"', '"window 2"', "event 41"].toSorted());
});

test("a page that reads no window, whose read fails or takes long, gets its events all the same", async () => {
  const none = connection();
  none.open();
  none.follow();
  await Bun.sleep(100);
  expect(none.out).toEqual(['"opened"']);
  await Bun.sleep(300);
  expect(none.out[1]).toBe("event 1");

  const slow = connection(5_000);
  slow.open();
  slow.window();
  slow.follow();
  await Bun.sleep(1_000);
  expect(slow.out).toEqual(['"opened"']);
  await Bun.sleep(1_200);
  expect(slow.out[1]).toBe("event 1");
});

test("a chat followed already and opened once more, after a lost link, keeps its answers among its events", async () => {
  const page = connection(0);
  page.follow();
  page.open();
  page.window();
  await Bun.sleep(20);
  expect(page.out[0]).toBe("event 1");
  expect(answers(page.out)).toEqual([]);
  page.arrives();
  expect(answers(page.out)).toEqual([JSON.stringify({ stream: EVENTS }), '"opened"', '"window 1"']);
});
