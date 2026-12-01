/**
 * `NativeChat` against a fake link (the calls it makes, answered at once or held): the open, sends, reconnects and
 * resyncs that went wrong on the phone, checked in milliseconds without a server, simulator or phone.
 */
import { describe, expect, test } from "bun:test";
import type { AppClient, ConnectionStateEvent, ResyncEvent } from "@omp-app/client";
import { AppFailure, AppPort, ChatSessionPort, SessionFileStore } from "@omp-app/contracts";
import { NativeChat } from "../src/chat";

const IDLE = {
  queuedMessages: { steering: [], followUp: [] },
  isStreaming: false,
  isCompacting: false,
};

const notFound = (what: string) =>
  new AppFailure({ code: "not_found", message: `${what} was not found`, retryable: false });

interface Call {
  readonly what: string;
  readonly args: Record<string, unknown>;
}

/**
 * A link whose `open` answers `opens` in turn; the first `windowFailures` file reads fail (the link dropping in the middle
 * of an open). Every call is recorded.
 */
function fakeLink(options: {
  opens: (() => Promise<{ threadId: string; sessionFile: string }>)[];
  prompt?: (threadId: string) => Promise<unknown>;
  windowFailures?: number;
}) {
  let windowFailures = options.windowFailures ?? 0;
  const calls: Call[] = [];
  const states = new Set<(event: ConnectionStateEvent) => void>();
  const resyncs = new Set<(event: ResyncEvent) => void>();
  let opened = 0;
  const chatPort = {
    open: (args: Record<string, unknown>) => {
      calls.push({ what: "open", args });
      const next = options.opens[Math.min(opened++, options.opens.length - 1)];
      if (next === undefined) throw new Error("no open answer");
      return next();
    },
    close: async (args: Record<string, unknown>) => {
      calls.push({ what: "close", args });
      return {};
    },
    setEventOptions: async () => ({}),
    openRequests: async () => [],
    answer: async (args: Record<string, unknown>) => {
      calls.push({ what: "answer", args });
      return {};
    },
    request: async (args: { threadId: string; method: string; params: unknown }) => {
      calls.push({ what: args.method, args: { threadId: args.threadId } });
      if (args.method === "get_state") return IDLE;
      if (args.method === "prompt")
        return options.prompt === undefined
          ? { resultFollows: true }
          : options.prompt(args.threadId);
      return {};
    },
  };
  const client = {
    port: (port: unknown) => {
      if (port === ChatSessionPort) return chatPort;
      if (port === SessionFileStore)
        return {
          readEntryWindow: async (args: Record<string, unknown>) => {
            calls.push({ what: "readEntryWindow", args });
            if (windowFailures > 0) {
              windowFailures -= 1;
              throw new Error("Connection to the app server closed");
            }
            return { entries: [], hasOlder: false };
          },
        };
      if (port === AppPort) return { reportClientTrace: async () => ({}) };
      throw new Error("unexpected port");
    },
    subscribe: async () => {
      calls.push({ what: "subscribe", args: {} });
      return { historyLost: false, onEvent: () => () => {}, unsubscribe: async () => {} };
    },
    onConnectionState: (listener: (event: ConnectionStateEvent) => void) => {
      states.add(listener);
      return () => states.delete(listener);
    },
    onResync: (listener: (event: ResyncEvent) => void) => {
      resyncs.add(listener);
      return () => resyncs.delete(listener);
    },
  } as unknown as AppClient;
  return {
    client,
    calls,
    count: (what: string) => calls.filter((call) => call.what === what).length,
    linkDrops: () => {
      for (const listener of [...states])
        listener({ state: "reconnecting" } as unknown as ConnectionStateEvent);
    },
    linkBack: () => {
      for (const listener of [...states])
        listener({ state: "open" } as unknown as ConnectionStateEvent);
    },
    resync: (event: ResyncEvent) => {
      for (const listener of [...resyncs]) listener(event);
    },
  };
}

const opened = (threadId: string) => async () => ({
  threadId,
  sessionFile: `/chats/${threadId}.jsonl`,
});
const settle = () => new Promise((done) => setTimeout(done, 0));

describe("NativeChat", () => {
  test("a message sent while a new chat still opens waits for it, and goes to the chat it opened", async () => {
    let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
    const link = fakeLink({
      opens: [() => new Promise((done) => (answer = done))],
    });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    const opening = chat.open();
    const sending = chat.send("hello");
    await settle();
    expect(link.count("prompt")).toBe(0);
    answer({ threadId: "t-new", sessionFile: "/chats/t-new.jsonl" });
    await opening;
    await sending;
    expect(link.calls.find((call) => call.what === "prompt")?.args.threadId).toBe("t-new");
  });

  test("an open that fails after the server gave the chat's view lets the view go, and opening again works", async () => {
    const link = fakeLink({ opens: [opened("t-1"), opened("t-1")], windowFailures: 1 });
    const chat = new NativeChat(link.client, { kind: "existing", threadId: "t-1" as never });
    await expect(chat.open()).rejects.toThrow("closed");
    // The server counts each open: one left held would keep the chat open there after the phone left it.
    expect(link.count("close")).toBe(1);
    await chat.open();
    expect(link.count("open")).toBe(2);
    expect(chat.store.getSnapshot().phase).toBe("live");
  });

  test("a message into a new, empty chat the server lost starts a new chat with the message, without an error", async () => {
    const link = fakeLink({
      opens: [opened("t-lost")],
      prompt: async () => {
        throw notFound("Thread t-lost");
      },
    });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    const gone: (string | null)[] = [];
    chat.onGone((unsent) => gone.push(unsent));
    await chat.open();
    await chat.send("are you there?");
    expect(gone).toEqual(["are you there?"]);
  });

  test("a new, empty chat the server lost while the link was down is reported gone when the link is back", async () => {
    const link = fakeLink({
      opens: [
        opened("t-lost"),
        async () => {
          throw notFound("Thread t-lost");
        },
      ],
    });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    const gone: (string | null)[] = [];
    chat.onGone((unsent) => gone.push(unsent));
    await chat.open();
    link.linkDrops();
    link.linkBack();
    await settle();
    await settle();
    expect(gone).toEqual([null]);
  });

  test("a resync of this chat's stream reads its file and state again; another chat's resync does not", async () => {
    const link = fakeLink({ opens: [opened("t-1")] });
    const chat = new NativeChat(link.client, { kind: "existing", threadId: "t-1" as never });
    await chat.open();
    const windows = link.count("readEntryWindow");
    const states = link.count("get_state");
    link.resync({ reason: "gap", stream: "A0.chatSession/event/t-other" } as never);
    await settle();
    expect([link.count("readEntryWindow"), link.count("get_state")]).toEqual([windows, states]);
    link.resync({ reason: "gap", stream: "A0.chatSession/event/t-1" } as never);
    await settle();
    expect([link.count("readEntryWindow"), link.count("get_state")]).toEqual([
      windows + 1,
      states + 1,
    ]);
  });
});
