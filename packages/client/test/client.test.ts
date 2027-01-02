import { describe, expect, test } from "bun:test";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import {
  APP_PROTOCOL,
  AppFailure,
  AppPort,
  type ClientFrame,
  ClientTraceReport,
  definePort,
  EventFrame,
  FRAME_CONTEXT_MARK,
  FrameContext,
  type HarnessInfo,
  LINK_BEAT_STREAM,
  parseClientFrame,
  type RequestId,
  type ServerFrame,
  SOCKET_DEVICE_PROTOCOL_PREFIX,
  SOCKET_PROTOCOL,
  serializeFrame,
  ThreadId,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { z } from "zod";
import {
  type AppClient,
  type ConnectionStateEvent,
  createAppClient,
  type FrameUnpacker,
  LinkLost,
  linkTrace,
  type OutageReport,
  type TimerScheduler,
  type WebSocketFactory,
  type WebSocketLike,
} from "../src";

const EventPort = definePort({
  name: "A0.testEvents",
  methods: {},
  events: {
    updated: {
      payload: z.object({ value: z.string() }).strict(),
    },
  },
});

interface FakeConnection {
  readonly socket: FakeSocket;
  readonly url: string;
  hello: boolean;
  subscriptions: Set<string>;
  received: ClientFrame[];
}

class FakeSocket implements WebSocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  closed = false;

  constructor(private readonly onSend: (socket: FakeSocket, data: string) => void) {}

  send(data: string): void {
    if (this.closed) throw new Error("socket closed");
    this.onSend(this, data);
  }

  /** As a browser's WebSocket: a code other than 1000 or 3000 to 4999 throws, and the socket stays open. */
  close(code?: number): void {
    if (code !== undefined && code !== 1000 && (code < 3000 || code > 4999)) {
      throw Object.assign(new Error(`close code ${code} is not allowed`), {
        name: "InvalidAccessError",
      });
    }
    if (this.closed) return;
    this.closed = true;
    this.onclose?.({});
  }

  open(): void {
    if (!this.closed) this.onopen?.({});
  }

  deliver(frame: ServerFrame): void {
    if (!this.closed) this.onmessage?.({ data: serializeFrame(frame) });
  }
}

/** The server's end of a link that packs each frame against the ones before it (`FRAMES_CONTEXT_PARAM`). */
function packsInContext(socket: FakeSocket): void {
  const context = new FrameContext();
  socket.deliver = (frame) => {
    const text = Buffer.from(serializeFrame(frame));
    const dictionary = context.before;
    const packed = deflateRawSync(text, dictionary === undefined ? {} : { dictionary });
    context.add(text);
    const message = new Uint8Array([FRAME_CONTEXT_MARK, ...packed]);
    if (!socket.closed) socket.onmessage?.({ data: message.buffer });
  };
}

const unpackFrames: FrameUnpacker = {
  inflate: (deflated, dictionary) =>
    inflateRawSync(deflated, dictionary === undefined ? {} : { dictionary }),
  text: (bytes) => Buffer.from(bytes).toString("utf8"),
};

class FakeServer {
  readonly connections: FakeConnection[] = [];
  readonly cancelled = new Set<string>();
  readonly callIds: string[] = [];
  /** Events the fake server replays to a subscription that asks for a cursor, sent before its result. */
  readonly replay: ServerFrame[] = [];
  readonly subscribeAfterSeq: Array<number | undefined> = [];
  /** The streams the client asked the server to stop, in order. */
  readonly unsubscribed: string[] = [];
  /** What it had sent already as it hears of the next one of these. */
  beforeUnsubscribed: (() => void) | undefined;
  readonly resyncConflicts = new Set<number>();
  /** Connection indexes whose subscribe requests are refused with `not_found`. */
  readonly refusedSubscriptions = new Set<number>();
  /** Subscribe requests held unanswered, oldest first, until `answerHeldSubscribe` answers the first of them. */
  readonly heldSubscribes: Array<{
    socket: FakeSocket;
    id: z.infer<typeof RequestId>;
    stream: string;
  }> = [];
  /** Holds the next subscribe request instead of answering it. */
  holdNextSubscribe = false;
  /** Holds the next health call instead of answering it, until `answerHeldHealth`. */
  holdNextHealth = false;
  private heldHealth: { socket: FakeSocket; id: z.infer<typeof RequestId> } | undefined;
  /** Connections that take frames and answer nothing, as a link that died without closing. */
  readonly silent = new Set<FakeConnection>();
  /** The link of the next hello ends right behind its welcome. */
  endsAfterWelcome = false;
  instanceId = "instance-1";
  /** What the welcome says the server can do. */
  capabilities: Record<string, { readonly state: "available"; readonly via: "host" }> = {};
  /** The harnesses its welcome names; none: a server of omp alone, or one from before it could run others. */
  harnesses: readonly HarnessInfo[] | undefined;
  private pendingCalls = new Map<string, FakeSocket>();
  private readonly factory: WebSocketFactory = (url) => {
    const socket = new FakeSocket((current, data) => this.receive(current, data));
    const connection: FakeConnection = {
      socket,
      url,
      hello: false,
      subscriptions: new Set(),
      received: [],
    };
    this.connections.push(connection);
    queueMicrotask(() => socket.open());
    return socket;
  };

  connectFactory(): WebSocketFactory {
    return this.factory;
  }

  current(): FakeConnection {
    const connection = this.connections.at(-1);
    if (!connection) throw new Error("no fake connection");
    return connection;
  }

  closeCurrent(): void {
    this.current().socket.close();
  }
  emit(stream: string, seq: number, value: unknown, connection = this.current()): void {
    const frame = EventFrame.parse({ type: "event", stream, seq, payload: value });
    connection.socket.deliver(frame);
  }

  /** Answers the oldest held subscribe request: refused with `not_found`, or accepted. */
  answerHeldSubscribe(refuse: boolean): void {
    const held = this.heldSubscribes.shift();
    if (!held) throw new Error("no subscribe request is held");
    if (refuse) {
      held.socket.deliver({
        type: "result",
        id: held.id,
        ok: false,
        error: { code: "not_found", message: "thread closed", retryable: false },
      });
      return;
    }
    held.socket.deliver({ type: "result", id: held.id, ok: true, value: { stream: held.stream } });
  }

  /** Answers the held health call: the link works. */
  answerHeldHealth(): void {
    const held = this.heldHealth;
    if (!held) throw new Error("no health call is held");
    this.heldHealth = undefined;
    held.socket.deliver({ type: "result", id: held.id, ok: true, value: { status: "ok" } });
  }

  private receive(socket: FakeSocket, text: string): void {
    const parsed = parseClientFrame(text);
    if (!parsed.ok) throw new Error("fake server received invalid client frame");
    const frame = parsed.value;
    const connection = this.connections.find((candidate) => candidate.socket === socket);
    if (!connection) throw new Error("unknown fake connection");
    connection.received.push(frame);
    if (this.silent.has(connection)) return;
    if (frame.type === "hello") {
      expect(frame.protocols).toEqual([APP_PROTOCOL]);
      expect(frame.client.name).toBe("@omp-app/client");
      connection.hello = true;
      socket.deliver({
        type: "welcome",
        protocol: APP_PROTOCOL,
        instanceId: this.instanceId,
        serverVersion: "test-server",
        omp: null,
        capabilities: this.capabilities,
        ...(this.harnesses === undefined ? {} : { harnesses: this.harnesses }),
      } as ServerFrame);
      if (this.endsAfterWelcome) {
        this.endsAfterWelcome = false;
        socket.close();
      }
      return;
    }
    if (frame.type === "cancel") {
      this.cancelled.add(frame.id);
      this.pendingCalls.delete(frame.id);
      return;
    }
    if (frame.type === "subscribe") {
      this.subscribeAfterSeq.push(frame.afterSeq);
      if (this.holdNextSubscribe) {
        this.holdNextSubscribe = false;
        this.heldSubscribes.push({ socket, id: frame.id, stream: frame.stream });
        return;
      }
      if (this.refusedSubscriptions.has(this.connections.indexOf(connection))) {
        socket.deliver({
          type: "result",
          id: frame.id,
          ok: false,
          error: { code: "not_found", message: "thread closed", retryable: false },
        });
        return;
      }
      if (
        frame.afterSeq !== undefined &&
        this.resyncConflicts.has(this.connections.indexOf(connection))
      ) {
        socket.deliver({
          type: "result",
          id: frame.id,
          ok: false,
          error: { code: "conflict", message: "stale", retryable: false },
        });
        return;
      }
      if (frame.afterSeq !== undefined) {
        for (const event of this.replay) {
          if (
            event.type === "event" &&
            event.stream === frame.stream &&
            event.seq > frame.afterSeq
          ) {
            socket.deliver(event);
          }
        }
      }
      connection.subscriptions.add(frame.stream);
      socket.deliver({ type: "result", id: frame.id, ok: true, value: { stream: frame.stream } });
      return;
    }
    if (frame.type === "unsubscribe") {
      this.unsubscribed.push(frame.stream);
      this.beforeUnsubscribed?.();
      this.beforeUnsubscribed = undefined;
      connection.subscriptions.delete(frame.stream);
      socket.deliver({ type: "result", id: frame.id, ok: true, value: null });
      return;
    }
    this.callIds.push(frame.id);
    this.pendingCalls.set(frame.id, socket);
    if (frame.method === "health") {
      if (this.holdNextHealth) {
        this.holdNextHealth = false;
        this.heldHealth = { socket, id: frame.id };
        return;
      }
      socket.deliver({ type: "result", id: frame.id, ok: true, value: { status: "ok" } });
    } else if (frame.method === "capabilities" || frame.method === "requestOmpUpdate") {
      return;
    } else {
      socket.deliver({
        type: "result",
        id: frame.id,
        ok: false,
        error: { code: "omp_error", message: "test failure", retryable: false },
      });
    }
  }
}

const immediateTimers: TimerScheduler = {
  setTimeout(handler) {
    queueMicrotask(handler);
    return handler;
  },
  clearTimeout() {},
};

async function eventually(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise<void>((resolve) => queueMicrotask(resolve));
  }
  throw new Error("condition did not become true");
}

/** How a call ends: `settled` once it has, with the error it rejected with (undefined when it resolved). */
interface Settlement {
  settled: boolean;
  error?: unknown;
}

/** Follows a call to its end. Read it after `eventually`, which gives a call that fails at once a few turns to settle. */
function settle(call: Promise<unknown>): Settlement {
  const outcome: Settlement = { settled: false };
  call.then(
    () => {
      outcome.settled = true;
    },
    (error: unknown) => {
      outcome.settled = true;
      outcome.error = error;
    },
  );
  return outcome;
}

async function openClient(server: FakeServer, url = "ws://127.0.0.1:4317/ws"): Promise<AppClient> {
  const client = createAppClient({
    url,
    token: "test-token",
    webSocketFactory: server.connectFactory(),
    timers: immediateTimers,
    reconnect: { baseDelayMs: 0, maxDelayMs: 0, maxAttempts: 5 },
  });
  await eventually(() => client.connectionState === "open");
  return client;
}

describe("createAppClient", () => {
  test("appends the upgrade token, sends C0 hello, and exposes typed port proxies", async () => {
    const server = new FakeServer();
    const client = await openClient(server, "ws://127.0.0.1:4317/ws?origin=test#fragment");
    expect(server.current().url).toBe(
      "ws://127.0.0.1:4317/ws?origin=test&token=test-token#fragment",
    );
    expect(server.current().hello).toBe(true);

    const app = client.port(AppPort);
    const failedCall = app.serverInfo({});
    await expect(failedCall).rejects.toBeInstanceOf(AppFailure);
    await expect(failedCall).rejects.toMatchObject({ appError: { code: "omp_error" } });
    expect(await app.health({})).toEqual({ status: "ok" });
    client.dispose();
  });

  /** A panel's client, recording the protocols each of its sockets offered. */
  const panelClient = (server: FakeServer, device: string) => {
    const factory = server.connectFactory();
    const offered: (readonly string[] | undefined)[] = [];
    const client = createAppClient({
      url: "ws://127.0.0.1:4317/ws",
      device,
      webSocketFactory: (url, protocols) => {
        offered.push(protocols);
        return factory(url);
      },
      timers: immediateTimers,
      reconnect: { baseDelayMs: 0, maxDelayMs: 0 },
    });
    return { client, offered };
  };

  test("until the welcome the server is taken for what it was at its last one; then for what it says", async () => {
    const server = new FakeServer();
    server.capabilities = { "host.window-since": { state: "available", via: "host" } };
    const client = createAppClient({
      url: "ws://localhost/ws",
      webSocketFactory: server.connectFactory(),
      knownCapabilities: ["host.window-light", "host.window-since"],
    });
    expect(client.hasCapability("host.window-light")).toBe(true);
    expect(client.hasCapability("host.windows-batch")).toBe(false);
    await client.port(AppPort).health({});
    expect(client.hasCapability("host.window-light")).toBe(false);
    expect(client.capabilityKeys).toEqual(["host.window-since"]);
    client.dispose();
  });

  test("likewise for the harnesses it runs chats with: a server that names none runs omp's alone", async () => {
    const server = new FakeServer();
    const omp = { id: "omp", name: "omp", version: "19.8.14" };
    const other = { id: "echo", name: "Echo", version: null, methods: ["prompt"] };
    server.harnesses = [omp, other];
    const client = createAppClient({
      url: "ws://localhost/ws",
      webSocketFactory: server.connectFactory(),
      timers: immediateTimers,
      reconnect: { baseDelayMs: 0, maxDelayMs: 0 },
      knownHarnesses: [omp],
    });
    expect(client.harnesses).toEqual([omp]);
    await client.port(AppPort).health({});
    expect(client.harnesses).toEqual([omp, other]);
    // Its owner went back to the release before it.
    server.harnesses = undefined;
    server.closeCurrent();
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    expect(client.harnesses).toEqual([]);
    client.dispose();
  });

  test("an app that says nothing of harnesses is told of none: it would not know what to do with their chats", async () => {
    const server = new FakeServer();
    server.harnesses = [{ id: "echo", name: "Echo", version: null, methods: ["prompt"] }];
    const client = createAppClient({
      url: "ws://localhost/ws",
      webSocketFactory: server.connectFactory(),
      timers: immediateTimers,
    });
    await client.port(AppPort).health({});
    expect(client.harnesses).toEqual([]);
    client.dispose();
  });

  test("a panel's key goes in the socket's protocols, at every connection, never in the address", async () => {
    const server = new FakeServer();
    const key = "aB3_-".repeat(8).concat("xyz");
    const { client, offered } = panelClient(server, key);
    await eventually(() => client.connectionState === "open");
    server.closeCurrent();
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    expect(server.connections.map((connection) => connection.url)).toEqual([
      "ws://127.0.0.1:4317/ws",
      "ws://127.0.0.1:4317/ws",
    ]);
    const panel = [SOCKET_PROTOCOL, `${SOCKET_DEVICE_PROTOCOL_PREFIX}${key}`];
    expect(offered).toEqual([panel, panel]);
    client.dispose();
  });

  test("a client whose WebSocket has no compression asks for deflated frames and reads them as binary messages", async () => {
    const server = new FakeServer();
    const factory = server.connectFactory();
    const sockets: WebSocketLike[] = [];
    const client = createAppClient({
      url: "ws://127.0.0.1:4317/ws",
      token: "test-token",
      webSocketFactory: (url, protocols) => {
        const socket = factory(url, protocols) as FakeSocket;
        // The server's frames arrive deflated, each a binary message.
        socket.deliver = (frame) => {
          const packed = deflateRawSync(serializeFrame(frame));
          if (!socket.closed)
            socket.onmessage?.({
              data: packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength),
            });
        };
        sockets.push(socket);
        return socket;
      },
      timers: immediateTimers,
      reconnect: { baseDelayMs: 0, maxDelayMs: 0, maxAttempts: 2 },
      unpackFrames,
    });
    await eventually(() => client.connectionState === "open");
    expect(server.current().url).toBe(
      "ws://127.0.0.1:4317/ws?token=test-token&frames=deflate&context=1",
    );
    expect(sockets[0]?.binaryType).toBe("arraybuffer");
    expect(await client.port(AppPort).health({})).toEqual({ status: "ok" });
    client.dispose();
  });

  test("frames packed against the ones before them are read, on each link from its first on", async () => {
    const server = new FakeServer();
    const factory = server.connectFactory();
    const client = createAppClient({
      url: "ws://127.0.0.1:4317/ws",
      token: "test-token",
      webSocketFactory: (url) => {
        const socket = factory(url) as FakeSocket;
        packsInContext(socket);
        return socket;
      },
      timers: immediateTimers,
      reconnect: { baseDelayMs: 0, maxDelayMs: 0 },
      unpackFrames,
    });
    await eventually(() => client.connectionState === "open");
    // Far more than what is kept of it.
    for (let at = 0; at < 1_500; at += 1)
      expect(await client.port(AppPort).health({})).toEqual({ status: "ok" });
    server.closeCurrent();
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    expect(await client.port(AppPort).health({})).toEqual({ status: "ok" });
    client.dispose();
  });

  test("a host's key of no key's shape is not offered, which a browser would refuse, so the server can say not paired", async () => {
    const server = new FakeServer();
    const { client, offered } = panelClient(server, "a key, with spaces");
    await eventually(() => client.connectionState === "open");
    expect(offered).toEqual([undefined]);
    expect(server.current().url).toBe("ws://127.0.0.1:4317/ws");
    client.dispose();
  });

  test("aborting a call sends cancel and rejects with AppFailure cancelled", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const app = client.port(AppPort);
    const controller = new AbortController();
    const call = app.capabilities({}, { signal: controller.signal });
    await eventually(() => server.callIds.length === 1);
    controller.abort();
    await expect(call).rejects.toMatchObject({ appError: { code: "cancelled" } });
    expect(server.cancelled.has(server.callIds[0] ?? "")).toBe(true);
    client.dispose();
  });

  test("resumes subscriptions after reconnect without duplicate events or gaps", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const threadId = ThreadId.parse("thread-1");
    const subscription = await client.subscribe(EventPort, "updated", { scope: threadId });
    const received: Array<{ value: string; seq: number }> = [];
    subscription.onEvent((payload, seq) => received.push({ value: payload.value, seq }));
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => received.length === 1);

    server.closeCurrent();
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    server.emit("A0.testEvents/updated/thread-1", 2, { value: "two" });
    await eventually(() => received.length === 2);
    expect(received).toEqual([
      { value: "one", seq: 1 },
      { value: "two", seq: 2 },
    ]);
    expect(server.subscribeAfterSeq).toContain(1);
    client.dispose();
  });

  test("stale resume emits resync and retries a fresh subscription", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const subscription = await client.subscribe(EventPort, "updated", { scope: "thread-1" });
    const resync: string[] = [];
    client.onResync((event) => resync.push(event.reason));
    subscription.onEvent(() => {});
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => subscription.lastSeq === 1);
    server.resyncConflicts.add(1);
    server.closeCurrent();
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    expect(resync).toContain("stale-resume");
    expect(server.subscribeAfterSeq).toEqual([undefined, 1, undefined]);
    client.dispose();
  });

  test("an onEvent listener gets the events the server replays before it acknowledges the subscription", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    server.replay.push(
      EventFrame.parse({
        type: "event",
        stream: "A0.testEvents/updated/thread-1",
        seq: 1,
        payload: { value: "one" },
      }),
      EventFrame.parse({
        type: "event",
        stream: "A0.testEvents/updated/thread-1",
        seq: 2,
        payload: { value: "two" },
      }),
    );
    const received: Array<{ value: string; seq: number }> = [];
    const subscription = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      afterSeq: 0,
      onEvent: (payload, seq) => received.push({ value: payload.value, seq }),
    });
    expect(received).toEqual([
      { value: "one", seq: 1 },
      { value: "two", seq: 2 },
    ]);
    expect(subscription.lastSeq).toBe(2);
    expect(server.subscribeAfterSeq).toEqual([0]);
    client.dispose();
  });

  test("a replayed frame standing for the frames left out before it continues the sequence; a frame that skips more is a gap", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const resyncs: string[] = [];
    client.onResync((event) => resyncs.push(event.reason));
    server.replay.push(
      EventFrame.parse({
        type: "event",
        stream: "A0.testEvents/updated/thread-1",
        seq: 1,
        payload: { value: "one" },
      }),
      EventFrame.parse({
        type: "event",
        stream: "A0.testEvents/updated/thread-1",
        seq: 4,
        from: 2,
        payload: { value: "four" },
      }),
    );
    const received: Array<{ value: string; seq: number }> = [];
    await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      afterSeq: 0,
      onEvent: (payload, seq) => received.push({ value: payload.value, seq }),
    });
    expect(received).toEqual([
      { value: "one", seq: 1 },
      { value: "four", seq: 4 },
    ]);
    expect(resyncs).toEqual([]);

    server.emit("A0.testEvents/updated/thread-1", 6, { value: "six" });
    await eventually(() => received.length === 3);
    expect(resyncs).toEqual(["gap"]);
    client.dispose();
  });

  test("an event this page cannot read is passed over with a resync, and the link stays for the next one", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const resyncs: string[] = [];
    client.onResync((event) => resyncs.push(event.reason));
    const received: Array<{ value: string; seq: number }> = [];
    await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      afterSeq: 0,
      onEvent: (payload, seq) => received.push({ value: payload.value, seq }),
    });
    // A newer server's event: its value is not what this page's schema reads.
    server.emit("A0.testEvents/updated/thread-1", 1, { value: 42 });
    server.emit("A0.testEvents/updated/thread-1", 2, { value: "two" });
    await eventually(() => received.length === 1);
    expect(received).toEqual([{ value: "two", seq: 2 }]);
    expect(resyncs).toEqual(["invalid-event"]);
    expect(server.connections).toHaveLength(1);
    client.dispose();
  });

  test("a reconnect before any event asks from the start again, and says that events may have been missed", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const lost: string[] = [];
    client.onResync(({ reason }) => lost.push(reason));
    await client.subscribe(EventPort, "updated", { scope: "thread-1", afterSeq: 0 });
    server.closeCurrent();
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    await eventually(() => server.subscribeAfterSeq.length === 2);
    expect(server.subscribeAfterSeq).toEqual([0, 0]);
    // From the start the server tells only what no file holds.
    expect(lost).toEqual(["stale-resume"]);
    client.dispose();
  });

  test("a subscription without a cursor resumes live until it has seen an event", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    await client.subscribe(EventPort, "updated", { scope: "thread-1" });
    server.closeCurrent();
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    await eventually(() => server.subscribeAfterSeq.length === 2);
    expect(server.subscribeAfterSeq).toEqual([undefined, undefined]);
    client.dispose();
  });

  test("a second subscribe to a stream already subscribed takes its onEvent listener, with no second request", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const first = await client.subscribe(EventPort, "updated", { scope: "thread-1" });
    const received: Array<{ value: string; seq: number }> = [];
    const second = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: (payload, seq) => received.push({ value: payload.value, seq }),
    });
    expect(second.stream).toBe(first.stream);
    expect(server.subscribeAfterSeq).toEqual([undefined]);
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => received.length === 1);
    expect(received).toEqual([{ value: "one", seq: 1 }]);
    client.dispose();
  });

  test("a second subscribe waits with the first one while that is asked for, over a next link too", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const asked = { scope: "thread-1", afterSeq: 0 };
    server.holdNextSubscribe = true;
    const first = settle(client.subscribe(EventPort, "updated", asked));
    await eventually(() => server.heldSubscribes.length === 1);
    const second = settle(client.subscribe(EventPort, "updated", asked));
    await turns(20);
    expect(second.settled).toBe(false);
    server.closeCurrent();
    await eventually(() => first.settled && second.settled);
    expect(second.error).toBeUndefined();

    // Refused, it asks for itself.
    const other = { scope: "thread-2", afterSeq: 0 };
    server.holdNextSubscribe = true;
    const refused = settle(client.subscribe(EventPort, "updated", other));
    await eventually(() => server.heldSubscribes.length === 2);
    const own = settle(client.subscribe(EventPort, "updated", other));
    server.heldSubscribes.shift();
    server.answerHeldSubscribe(true);
    await eventually(() => refused.settled && own.settled);
    expect(refused.error).toBeDefined();
    expect(own.error).toBeUndefined();
    client.dispose();
  });

  test("an event sent for a caller that has let the stream go does not stand for the ones asked for anew", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const stream = "A0.testEvents/updated/thread-1";
    const asked = { scope: "thread-1", afterSeq: 0 };
    const before = await client.subscribe(EventPort, "updated", asked);
    for (const seq of [1, 2]) server.emit(stream, seq, { value: `${seq}` });
    await eventually(() => before.lastSeq === 2);
    server.beforeUnsubscribed = () => server.emit(stream, 3, { value: "3" });
    void before.unsubscribe();
    server.holdNextSubscribe = true;
    const heard: number[] = [];
    const again = client.subscribe(EventPort, "updated", {
      ...asked,
      onEvent: (_payload, seq) => heard.push(seq),
    });
    await eventually(() => server.heldSubscribes.length === 1);
    for (const seq of [1, 2, 3]) server.emit(stream, seq, { value: `${seq}` });
    server.answerHeldSubscribe(false);
    expect((await again).historyLost).toBe(false);
    expect(heard).toEqual([1, 2, 3]);
    client.dispose();
  });

  test("what the server tells again of a stream whose oldest events it has let go of is heard from there on", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const stream = "A0.testEvents/updated/thread-1";
    server.replay.push(
      EventFrame.parse({ type: "event", stream, seq: 401, from: 166, payload: { value: "a" } }),
      EventFrame.parse({ type: "event", stream, seq: 402, payload: { value: "b" } }),
    );
    const heard: number[] = [];
    const lost: string[] = [];
    client.onResync(({ reason }) => lost.push(reason));
    const subscription = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      afterSeq: 0,
      onEvent: (_payload, seq) => heard.push(seq),
    });
    server.emit(stream, 403, { value: "c" });
    await eventually(() => subscription.lastSeq === 403);
    expect(heard).toEqual([401, 402, 403]);
    expect(lost).toEqual([]);
    client.dispose();
  });

  test("a second subscribe that asks for the history says it was lost once the first has had it", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const asked = { scope: "thread-1", afterSeq: 0 };
    const first = await client.subscribe(EventPort, "updated", asked);
    // Nothing went by yet: what comes reaches both.
    expect((await client.subscribe(EventPort, "updated", asked)).historyLost).toBe(false);
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => first.lastSeq === 1);
    // A second view of a chat in the middle of a reply: it reads the reply so far itself.
    expect((await client.subscribe(EventPort, "updated", asked)).historyLost).toBe(true);
    expect(first.historyLost).toBe(false);
    client.dispose();
  });

  test("a first subscribe the server cannot replay from zero is live-only, with no resync, and says its history was lost", async () => {
    const server = new FakeServer();
    server.resyncConflicts.add(0);
    const client = await openClient(server);
    const resyncs: string[] = [];
    client.onResync((event) => resyncs.push(event.reason));
    const seqs: number[] = [];
    const subscription = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      afterSeq: 0,
      onEvent: (_payload, seq) => seqs.push(seq),
    });
    expect(server.subscribeAfterSeq).toEqual([0, undefined]);
    expect(resyncs).toEqual([]);
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => seqs.length === 1);
    expect(subscription.lastSeq).toBe(1);
    // What happened before it reached this page neither by replay nor live: the caller reads it again (a chat's window).
    expect(subscription.historyLost).toBe(true);
    server.resyncConflicts.delete(0);
    const replayed = await client.subscribe(EventPort, "updated", {
      scope: "thread-2",
      afterSeq: 0,
    });
    expect(replayed.historyLost).toBe(false);
    client.dispose();
  });

  test("a refused subscribe leaves no record: its retry sends a new request", async () => {
    const server = new FakeServer();
    server.refusedSubscriptions.add(0);
    const client = await openClient(server);
    await expect(
      client.subscribe(EventPort, "updated", { scope: "thread-1" }),
    ).rejects.toMatchObject({ appError: { code: "not_found" } });
    server.refusedSubscriptions.delete(0);
    const seqs: number[] = [];
    const subscription = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: (_payload, seq) => seqs.push(seq),
    });
    expect(server.subscribeAfterSeq).toEqual([undefined, undefined]);
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => seqs.length === 1);
    expect(subscription.lastSeq).toBe(1);
    client.dispose();
  });

  test("a refused resubscribe leaves no record: a later subscribe sends a new request and its events arrive", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const failures: string[] = [];
    client.onResync((event) => {
      if (event.reason === "subscription-failed") failures.push(event.reason);
    });
    await client.subscribe(EventPort, "updated", { scope: "thread-1" });
    server.refusedSubscriptions.add(1);
    server.closeCurrent();
    await eventually(() => failures.length === 1);
    // The server takes subscribes again: a later subscribe must make a new record, not join the refused one.
    server.refusedSubscriptions.delete(1);
    const seqs: number[] = [];
    const later = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: (_payload, seq) => seqs.push(seq),
    });
    expect(server.subscribeAfterSeq).toHaveLength(3);
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => seqs.length === 1);
    expect(later.lastSeq).toBe(1);
    client.dispose();
  });

  test("a refused first subscribe leaves no record: a later subscribe makes a fresh one and gets its events", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    // The first subscribe's request is held, so its record is still pending while the rest of the sequence runs.
    server.holdNextSubscribe = true;
    const first = client
      .subscribe(EventPort, "updated", { scope: "thread-1" })
      .catch((error: unknown) => error);
    await eventually(() => server.heldSubscribes.length === 1);
    // The server refuses the first request: its record leaves the map, so the next subscribe asks for a new one.
    server.answerHeldSubscribe(true);
    expect(await first).toMatchObject({ appError: { code: "not_found" } });
    const seqs: number[] = [];
    const later = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: (_payload, seq) => seqs.push(seq),
    });
    expect(server.subscribeAfterSeq).toHaveLength(2);
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => seqs.length === 1);
    expect(later.lastSeq).toBe(1);
    client.dispose();
  });

  test("letting go of one hold on a shared stream leaves the stream to the others, and the server hears once", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const received: number[] = [];
    const first = await client.subscribe(EventPort, "updated", { scope: "thread-1" });
    const second = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: (_payload, seq) => received.push(seq),
    });
    await first.unsubscribe();
    expect(server.unsubscribed).toEqual([]);
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => received.length === 1);
    expect(second.lastSeq).toBe(1);
    await second.unsubscribe();
    expect(server.unsubscribed).toEqual(["A0.testEvents/updated/thread-1"]);
    client.dispose();
  });

  test("a listener goes with the hold that attached it; the other hold's listener keeps receiving", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const kept: number[] = [];
    const dropped: number[] = [];
    const first = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: (_payload, seq) => kept.push(seq),
    });
    const second = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: (_payload, seq) => dropped.push(seq),
    });
    await second.unsubscribe();
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => kept.length === 1);
    expect(dropped).toEqual([]);
    expect(first.stream).toBe(second.stream);
    client.dispose();
  });

  test("a listener two holds attached gets each event once, and keeps it while either hold is there", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const seen: number[] = [];
    const listener = (_payload: { readonly value: string }, seq: number) => {
      seen.push(seq);
    };
    const first = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: listener,
    });
    await client.subscribe(EventPort, "updated", { scope: "thread-1", onEvent: listener });
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => seen.length === 1);
    expect(seen).toEqual([1]);
    await first.unsubscribe();
    server.emit("A0.testEvents/updated/thread-1", 2, { value: "two" });
    await eventually(() => seen.length === 2);
    expect(seen).toEqual([1, 2]);
    client.dispose();
  });

  test("a listener attached twice gets each event once, and the detach its onEvent returns removes it", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const first: number[] = [];
    await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: (_payload, seq) => first.push(seq),
    });
    const second: number[] = [];
    const onSecond = (_payload: { readonly value: string }, seq: number) => second.push(seq);
    const subscription = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: onSecond,
    });
    const detach = subscription.onEvent(onSecond);
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => first.length === 1);
    expect(second).toEqual([1]);
    detach();
    server.emit("A0.testEvents/updated/thread-1", 2, { value: "two" });
    await eventually(() => first.length === 2);
    expect(second).toEqual([1]);
    client.dispose();
  });

  test("a refused resume stops the subscription and reports it instead of going silent", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const subscription = await client.subscribe(EventPort, "updated", { scope: "thread-1" });
    const failures: Array<{ reason: string; code: string | undefined }> = [];
    client.onResync((event) => failures.push({ reason: event.reason, code: event.error?.code }));
    const values: unknown[] = [];
    subscription.onEvent((payload) => values.push(payload));
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => subscription.lastSeq === 1);
    server.refusedSubscriptions.add(1);
    server.closeCurrent();
    await eventually(() => failures.some((failure) => failure.reason === "subscription-failed"));
    expect(failures).toContainEqual({ reason: "subscription-failed", code: "not_found" });
    server.emit("A0.testEvents/updated/thread-1", 2, { value: "two" });
    // Frames are handled in order, so a reply to a later call proves the event was processed.
    expect(await client.port(AppPort).health({})).toEqual({ status: "ok" });
    expect(values).toEqual([{ value: "one" }]);
    client.dispose();
  });
  test("instance changes emit resync before fresh subscription", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const subscription = await client.subscribe(EventPort, "updated", { scope: "thread-1" });
    const reasons: string[] = [];
    client.onResync((event) => reasons.push(event.reason));
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => subscription.lastSeq === 1);
    server.instanceId = "instance-2";
    server.closeCurrent();
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    expect(reasons).toContain("instance-changed");
    expect(server.subscribeAfterSeq).toEqual([undefined, undefined]);
    client.dispose();
  });

  test("connection state listeners observe reconnecting and disposal closes the client", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const states: string[] = [];
    client.onConnectionState((event) => states.push(event.state));
    server.closeCurrent();
    await eventually(() => states.includes("reconnecting"));
    await eventually(() => states.filter((state) => state === "open").length >= 2);
    client.dispose();
    expect(client.connectionState).toBe("closed");
    expect(states).toContain("reconnecting");
  });

  test("reconnectNow starts a reconnect that waits for its next try at once", async () => {
    const server = new FakeServer();
    const client = createAppClient({
      url: "ws://127.0.0.1:4317/ws",
      token: "test-token",
      webSocketFactory: server.connectFactory(),
      // The next try waits a minute: only reconnectNow can start it within the test.
      timers: { setTimeout: (handler) => handler, clearTimeout() {} },
      reconnect: { baseDelayMs: 60_000, maxDelayMs: 60_000 },
    });
    await eventually(() => client.connectionState === "open");
    server.closeCurrent();
    await eventually(() => client.connectionState === "reconnecting");
    expect(server.connections).toHaveLength(1);
    client.reconnectNow();
    await eventually(() => client.connectionState === "open");
    expect(server.connections).toHaveLength(2);
    client.dispose();
  });

  test("reconnectNow drops an open link for a new one, and the old link's close starts nothing more", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const states: string[] = [];
    client.onConnectionState((event) => states.push(event.state));
    const first = server.current().socket;
    const waiting = settle(client.port(AppPort).requestOmpUpdate({}));
    await eventually(() => server.callIds.length === 1);
    client.reconnectNow();
    expect(first.closed).toBe(true);
    await eventually(() => client.connectionState === "open" && server.connections.length === 2);
    await eventually(() => waiting.settled);
    expect(waiting.error).toMatchObject({ appError: { code: "unavailable" } });
    for (let turn = 0; turn < 20; turn += 1)
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(server.connections).toHaveLength(2);
    expect(states).toEqual(["open", "reconnecting", "open"]);
    client.dispose();
  });

  test("a link that ends right behind its welcome does not open the next one, which is still connecting", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    server.endsAfterWelcome = true;
    server.closeCurrent();
    const answer = settle(client.port(AppPort).requestOmpUpdate({}));
    await eventually(() => answer.settled || server.callIds.length === 1);
    expect(answer.error).toBeUndefined();
    client.dispose();
  });

  test("a list whose answer the link lost is asked for again over the next link, and comes", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    server.holdNextHealth = true;
    const waiting = settle(client.port(AppPort).health({}));
    await eventually(() => server.callIds.length === 1);
    server.closeCurrent();
    await eventually(() => waiting.settled);
    expect(waiting.error).toBeUndefined();
    expect(server.connections).toHaveLength(2);
    expect(server.callIds).toHaveLength(2);
    client.dispose();
  });

  test("a call that would do it twice fails as its link is lost, and a refusal stands at once", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const once = settle(client.port(AppPort).requestOmpUpdate({}));
    await eventually(() => server.callIds.length === 1);
    server.closeCurrent();
    await eventually(() => once.settled);
    expect(once.error).toBeInstanceOf(LinkLost);
    await eventually(() => client.connectionState === "open");
    expect(server.callIds).toHaveLength(1);

    const refused = settle(client.port(AppPort).serverInfo({}));
    await eventually(() => refused.settled);
    expect(refused.error).toMatchObject({ appError: { code: "omp_error" } });
    expect(server.callIds).toHaveLength(2);
    client.dispose();
  });

  test("a stream asked for as the link is lost is followed over the next one", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    server.holdNextSubscribe = true;
    const seqs: number[] = [];
    const following = client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: (_payload, seq) => seqs.push(seq),
    });
    await eventually(() => server.heldSubscribes.length === 1);
    server.closeCurrent();
    await following;
    expect(server.connections).toHaveLength(2);
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => seqs.length === 1);
    client.dispose();
  });

  test("what is followed goes out ahead of the calls made with it, so that no change falls between them", async () => {
    const server = new FakeServer();
    const client = createAppClient({
      url: "ws://app.test/ws",
      webSocketFactory: server.connectFactory(),
    });
    const sent = () =>
      server
        .current()
        .received.map((frame) => (frame.type === "call" ? frame.method : frame.type))
        .slice(1);
    const readAndFollow = async (scope: string, afterSeq?: number) => {
      const read = client.port(AppPort).health({});
      const followed = client.subscribe(EventPort, "updated", {
        scope,
        ...(afterSeq === undefined ? {} : { afterSeq }),
      });
      await Promise.all([read, followed]);
    };
    // As the link opens, and on one that is open.
    await readAndFollow("first");
    expect(sent()).toEqual(["subscribe", "health"]);
    await readAndFollow("second");
    expect(sent().slice(2)).toEqual(["subscribe", "health"]);
    // One with a cursor is told what it missed.
    await readAndFollow("third", 0);
    expect(sent().slice(4)).toEqual(["health", "subscribe"]);
    client.dispose();
  });

  test("reconnectNow leaves a page the server refused closed", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    server.current().socket.onclose?.({ code: 4401, reason: "not paired" });
    await eventually(() => client.connectionState === "closed");
    client.reconnectNow();
    for (let turn = 0; turn < 20; turn += 1)
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(server.connections).toHaveLength(1);
    expect(client.connectionState).toBe("closed");
    client.dispose();
  });

  /** A client whose timers run only when the test says (`fire`), open on `server`. */
  async function openWithTimers(
    server: FakeServer,
  ): Promise<{ client: AppClient; fire: () => void }> {
    const due: Array<() => void> = [];
    const client = createAppClient({
      url: "ws://127.0.0.1:4317/ws",
      token: "test-token",
      webSocketFactory: server.connectFactory(),
      timers: {
        setTimeout: (handler) => {
          due.push(handler);
          return handler;
        },
        clearTimeout: (handle) => {
          const at = due.indexOf(handle as () => void);
          if (at >= 0) due.splice(at, 1);
        },
      },
      reconnect: { baseDelayMs: 0, maxDelayMs: 0 },
    });
    await eventually(() => client.connectionState === "open");
    return {
      client,
      fire: () => {
        for (const handler of due.splice(0)) handler();
      },
    };
  }

  const calls = (connection: FakeConnection, method: string) =>
    connection.received.filter((frame) => frame.type === "call" && frame.method === method);

  test("calls made while a link check runs wait for it, and go on the link once it answers", async () => {
    const server = new FakeServer();
    const { client } = await openWithTimers(server);
    server.holdNextHealth = true;
    const checked = client.checkLink(4000);
    await eventually(() => calls(server.current(), "health").length === 1);
    const info = settle(client.port(AppPort).serverInfo({}));
    for (let turn = 0; turn < 20; turn += 1)
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(calls(server.current(), "serverInfo")).toHaveLength(0);

    server.answerHeldHealth();
    expect(await checked).toBe(true);
    await eventually(() => info.settled);
    expect(calls(server.current(), "serverInfo")).toHaveLength(1);
    expect(server.connections).toHaveLength(1);
    client.dispose();
  });

  test("a link check with no answer in time drops the link, and the calls that waited go on the new one", async () => {
    const server = new FakeServer();
    const { client, fire } = await openWithTimers(server);
    const dead = server.current();
    server.silent.add(dead);
    const checked = client.checkLink(4000);
    const info = settle(client.port(AppPort).serverInfo({}));
    await eventually(() => calls(dead, "health").length === 1);
    for (let turn = 0; turn < 20; turn += 1)
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    // Only the check went into the dead link.
    expect(calls(dead, "serverInfo")).toHaveLength(0);

    fire();
    expect(await checked).toBe(false);
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    await eventually(() => info.settled);
    expect(calls(server.current(), "serverInfo")).toHaveLength(1);
    expect(calls(dead, "serverInfo")).toHaveLength(0);
    client.dispose();
  });

  test("after a drop, tries that fail still say reconnecting until the link is back", async () => {
    const server = new FakeServer();
    const factory = server.connectFactory();
    let failures = 0;
    const client = createAppClient({
      url: "ws://127.0.0.1:4317/ws",
      token: "test-token",
      webSocketFactory: (url) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error("refused");
        }
        return factory(url);
      },
      timers: immediateTimers,
      reconnect: { baseDelayMs: 0, maxDelayMs: 0 },
    });
    await eventually(() => client.connectionState === "open");
    const states: string[] = [];
    client.onConnectionState((event) => states.push(event.state));
    failures = 2;
    server.closeCurrent();
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    expect(failures).toBe(0);
    expect(states).toEqual(["open", "reconnecting", "open"]);
    client.dispose();
  });

  test("treats unauthorized close codes as terminal permission failures", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const states: ConnectionStateEvent[] = [];
    client.onConnectionState((event) => states.push(event));
    server.current().socket.onclose?.({ code: 4401, reason: "invalid token" });
    await eventually(() => client.connectionState === "closed");
    expect(server.connections).toHaveLength(1);
    expect(states.at(-1)).toMatchObject({
      state: "closed",
      error: { code: "permission", message: "The launch link is not valid", retryable: false },
      refusal: "invalid",
    });
    client.dispose();
  });
  test("says a launch link an earlier start printed has expired, not that it is not valid", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const states: ConnectionStateEvent[] = [];
    client.onConnectionState((event) => states.push(event));
    server.current().socket.onclose?.({ code: 4401, reason: "expired token" });
    await eventually(() => client.connectionState === "closed");
    expect(states.at(-1)).toMatchObject({
      state: "closed",
      error: { code: "permission", message: "The launch link has expired", retryable: false },
      refusal: "expired",
    });
    client.dispose();
  });

  test("a listener that lets go of its hold during an event stops that hold's other listeners for it", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const seen: string[] = [];
    const held = await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: () => {
        seen.push("releases");
        void held.unsubscribe();
      },
    });
    held.onEvent(() => {
      seen.push("other");
    });
    const kept: number[] = [];
    await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: (_payload, seq) => kept.push(seq),
    });
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "one" });
    await eventually(() => kept.length === 1);
    expect(seen).toEqual(["releases"]);
    client.dispose();
  });

  test("a frame it cannot read closes that link, as a browser lets it, and a new one opens", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const first = server.current().socket;
    first.onmessage?.({ data: "{ not a frame" });
    await eventually(() => server.connections.length === 2 && client.connectionState === "open");
    // Left open, each link the page gives up on stays with the server until the page is reloaded.
    expect(first.closed).toBe(true);
  });

  test("a call made after the server refused the token fails with that refusal instead of waiting", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    server.current().socket.onclose?.({ code: 4401, reason: "invalid token" });
    await eventually(() => client.connectionState === "closed");
    const app = client.port(AppPort);
    const call = settle(app.capabilities({}));
    await eventually(() => call.settled);
    expect(call.error).toMatchObject({
      appError: { code: "permission", message: "The launch link is not valid", retryable: false },
    });
    client.dispose();
  });

  test("a disallowed page address closes the connection as an origin refusal, and later subscribes fail with it", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    const states: ConnectionStateEvent[] = [];
    client.onConnectionState((event) => states.push(event));
    await client.subscribe(EventPort, "updated", { scope: "thread-1" });
    server.current().socket.onclose?.({ code: 4403, reason: "origin not allowed" });
    await eventually(() => client.connectionState === "closed");
    expect(states.at(-1)).toMatchObject({
      state: "closed",
      error: {
        code: "permission",
        message: `This page address is not allowed to reach ${brand.name}`,
        retryable: false,
      },
      refusal: "origin",
    });
    const sameStream = settle(client.subscribe(EventPort, "updated", { scope: "thread-1" }));
    await eventually(() => sameStream.settled);
    expect(sameStream.error).toMatchObject({
      appError: {
        code: "permission",
        message: `This page address is not allowed to reach ${brand.name}`,
        retryable: false,
      },
    });
    const otherStream = settle(client.subscribe(EventPort, "updated", { scope: "thread-2" }));
    await eventually(() => otherStream.settled);
    expect(otherStream.error).toMatchObject({ appError: { code: "permission", retryable: false } });
    client.dispose();
  });

  test("after the reconnect budget is used up, a call fails at once instead of waiting", async () => {
    // Every connection closes before the server's welcome, so each attempt fails.
    const refusing: WebSocketFactory = () => {
      const socket = new FakeSocket(() => {});
      queueMicrotask(() => socket.close());
      return socket;
    };
    const client = createAppClient({
      url: "ws://127.0.0.1:4317/ws",
      token: "test-token",
      webSocketFactory: refusing,
      timers: immediateTimers,
      reconnect: { baseDelayMs: 0, maxDelayMs: 0, maxAttempts: 1 },
    });
    await eventually(() => client.connectionState === "closed");
    const call = settle(client.port(AppPort).capabilities({}));
    await eventually(() => call.settled);
    expect(call.error).toMatchObject({
      appError: { code: "unavailable", retryable: false },
    });
    client.dispose();
  });

  /** Lets queued microtasks run. */
  async function turns(count: number): Promise<void> {
    for (let turn = 0; turn < count; turn += 1)
      await new Promise<void>((resolve) => queueMicrotask(resolve));
  }

  /**
   * A client on `server` whose timers run when the test says (`fire`), on the test's clock; `stallNext()` makes the next
   * connection one that opens, takes frames and never answers (a link that stalls after its handshake), and
   * `stallNext({ opens: false })` one whose socket never opens (a handshake that never gets through).
   */
  async function openStallable(
    server: FakeServer,
    packed = false,
  ): Promise<{
    client: AppClient;
    fire: () => void;
    stallNext: (options?: { readonly opens?: boolean }) => void;
    clock: { now: number };
  }> {
    const due: Array<() => void> = [];
    const clock = { now: 1_000 };
    const factory = server.connectFactory();
    // How many of the next connections stall (`stallNext` once for each).
    let stall = 0;
    let stallOpens = true;
    const client = createAppClient({
      url: "ws://127.0.0.1:4317/ws",
      token: "test-token",
      webSocketFactory: (url) => {
        const socket = factory(url);
        if (packed) packsInContext(socket as FakeSocket);
        if (stall > 0) {
          stall -= 1;
          server.silent.add(server.current());
          // A handshake that never gets through: the socket never opens.
          if (!stallOpens) (socket as unknown as { open: () => void }).open = () => undefined;
        }
        return socket;
      },
      timers: {
        setTimeout: (handler) => {
          due.push(handler);
          return handler;
        },
        clearTimeout: (handle) => {
          const at = due.indexOf(handle as () => void);
          if (at >= 0) due.splice(at, 1);
        },
      },
      clock: () => clock.now,
      reconnect: { baseDelayMs: 0, maxDelayMs: 0 },
      ...(packed ? { unpackFrames } : {}),
    });
    await eventually(() => client.connectionState === "open");
    return {
      client,
      fire: () => {
        for (const handler of due.splice(0)) handler();
      },
      stallNext: (options = {}) => {
        stall += 1;
        stallOpens = options.opens ?? true;
      },
      clock,
    };
  }

  test("a try whose socket never opens is dropped at its time limit, and the next one goes at once", async () => {
    const server = new FakeServer();
    const { client, fire, stallNext } = await openStallable(server);
    stallNext({ opens: false });
    server.closeCurrent();
    fire(); // the reconnect's wait: the second connection never opens
    await eventually(() => server.connections.length === 2);
    await turns(20);
    expect(client.connectionState).toBe("reconnecting");
    fire(); // the try's time limit: dropped, and the next try is due at once
    expect(server.connections[1]?.socket.closed).toBe(true);
    fire();
    await eventually(() => server.connections.length === 3 && client.connectionState === "open");
    client.dispose();
  });

  test("a try whose socket opened waits for its welcome up to 32 s before it is dropped, while its spare stalls too", async () => {
    const server = new FakeServer();
    const { client, fire, stallNext, clock } = await openStallable(server);
    // A bad link: the try and its spare both open and are never welcomed.
    stallNext();
    stallNext();
    server.closeCurrent();
    fire(); // the reconnect's wait: the second connection opens and never answers
    await eventually(() => server.connections.length === 2);
    await turns(20);
    clock.now += 8_000;
    fire(); // the try's first limit: its handshake got through, so it is kept; its spare goes beside it
    await turns(20);
    expect(server.connections).toHaveLength(3);
    expect(server.connections[1]?.socket.closed).toBe(false);
    expect(client.connectionState).toBe("reconnecting");
    clock.now += 24_000;
    fire(); // 32 s: dropped, and the next try is due at once: the spare, already on its way
    expect(server.connections[1]?.socket.closed).toBe(true);
    // The spare as the try gets a spare of its own, which the server welcomes.
    for (let at = 0; at < 3 && client.connectionState !== "open"; at += 1) {
      fire();
      await turns(20);
    }
    expect(client.connectionState).toBe("open");
    expect(server.connections.filter((one) => !one.socket.closed)).toHaveLength(1);
    client.dispose();
  });

  test("a try slow to be welcomed gets a spare beside it, and the first welcomed is the link", async () => {
    const server = new FakeServer();
    const { client, fire, stallNext, clock } = await openStallable(server);
    const reports: OutageReport[] = [];
    client.onOutage((report) => reports.push(report));
    stallNext(); // a handshake packet lost: this try's welcome would come late
    server.closeCurrent();
    fire();
    await eventually(() => server.connections.length === 2);
    await turns(20);
    clock.now += 1_000;
    fire(); // too early for a spare
    await turns(20);
    expect(server.connections).toHaveLength(2);
    clock.now += 500;
    fire(); // 1.5 s: the spare goes, and is welcomed first
    await eventually(() => client.connectionState === "open");
    expect(server.connections).toHaveLength(3);
    expect(server.connections[1]?.socket.closed).toBe(true);
    expect(server.connections[2]?.socket.closed).toBe(false);
    await eventually(() => reports.length === 1);
    expect(reports[0]).toMatchObject({ cause: "closed", spare: true });
    client.dispose();
  });

  /** The server's welcome on a connection that was silent until now. */
  const welcomes = (server: FakeServer, connection: FakeConnection | undefined): void => {
    if (connection === undefined) throw new Error("no such connection");
    server.silent.delete(connection);
    connection.socket.deliver({
      type: "welcome",
      protocol: APP_PROTOCOL,
      instanceId: server.instanceId,
      serverVersion: "test-server",
      omp: null,
      capabilities: server.capabilities,
    } as ServerFrame);
  };

  test("a spare welcomed as the next try was due is the link, and that try is not made over it", async () => {
    const server = new FakeServer();
    const { client, fire, stallNext, clock } = await openStallable(server);
    stallNext();
    stallNext();
    server.closeCurrent();
    fire(); // the reconnect's wait: a try that opens and is not welcomed
    await turns(20);
    clock.now += 1_500;
    fire(); // its spare, not welcomed yet
    await turns(20);
    expect(server.connections).toHaveLength(3);
    clock.now += 30_500;
    fire(); // the try is dropped, the next one due at once: a hidden page's timer comes late
    expect(server.connections[1]?.socket.closed).toBe(true);
    welcomes(server, server.connections[2]);
    await eventually(() => client.connectionState === "open");
    fire();
    await turns(20);
    expect(server.connections).toHaveLength(3);
    expect(await client.port(AppPort).health({})).toEqual({ status: "ok" });
    client.dispose();
  });

  test("a spare welcomed while the link's check has no answer takes its place without waiting the check out", async () => {
    const server = new FakeServer();
    const { client, clock } = await openStallable(server);
    const reports: OutageReport[] = [];
    client.onOutage((report) => reports.push(report));
    server.silent.add(server.current());
    clock.now += 60_000;
    client.raceSpare();
    clock.now += 100;
    const checked = client.checkLink(4_000);
    const pressed = client.port(AppPort).health({});
    expect(await checked).toBe(false);
    expect(await pressed).toEqual({ status: "ok" });
    expect(server.connections).toHaveLength(2);
    await eventually(() => reports.length === 1);
    expect(reports[0]).toMatchObject({ cause: "no-answer", spare: true });
    client.dispose();
  });

  test("what a page says as it comes back does not hold a dead link in place of its spare", async () => {
    const server = new FakeServer();
    server.capabilities = {
      "host.link-beat": { state: "available", via: "host" },
      "host.link-rest": { state: "available", via: "host" },
    };
    const { client, clock } = await openStallable(server);
    client.rest(true);
    await turns(10);
    const first = server.current();
    server.silent.add(first);
    clock.now += 60_000;
    client.rest(false);
    client.noteTrace({ marks: { away_s: 60 }, gaps: [], supported: ["app-stay"] });
    client.raceSpare();
    clock.now += 100;
    expect(await client.checkLink(4_000)).toBe(false);
    expect(first.socket.closed).toBe(true);
    expect(await client.port(AppPort).health({})).toEqual({ status: "ok" });
    expect(server.connections).toHaveLength(2);
    client.dispose();
  });

  test("a check waits its time while a call that is not made twice is out on the link", async () => {
    const server = new FakeServer();
    const { client, clock } = await openStallable(server);
    const first = server.current();
    server.silent.add(first);
    const once = settle(client.port(AppPort).requestOmpUpdate({}));
    await turns(10);
    clock.now += 60_000;
    client.raceSpare();
    void client.checkLink(4_000);
    await turns(40);
    expect(server.connections).toHaveLength(2);
    expect(first.socket.closed).toBe(false);
    expect(once.settled).toBe(false);
    client.dispose();
  });

  test("small answers measure the link's round trip before any check, and a slow server call does not move it", async () => {
    const server = new FakeServer();
    const { client, clock } = await openStallable(server);
    // No check has run: a chat opened now is read by what the startup calls measured.
    expect(client.roundTripMs).toBeUndefined();
    const answered = async (ms: number): Promise<void> => {
      server.holdNextHealth = true;
      const call = client.port(AppPort).health({});
      await turns(5);
      clock.now += ms;
      server.answerHeldHealth();
      await call;
    };
    await answered(450);
    expect(client.roundTripMs).toBe(450);
    // A server call that took 10 s (a cold stats read) does not mark the link as one of 10 s.
    await answered(10_000);
    await answered(440);
    expect(client.roundTripMs).toBe(450);
    // A slow link: its answers are all slow, and the usual round trip follows them.
    for (let at = 0; at < 9; at += 1) await answered(1_200);
    expect(client.roundTripMs).toBe(1_200);
    client.dispose();
  });

  test("on a server that beats, a silent link gets a spare, and is replaced by it once silent past its limit", async () => {
    const server = new FakeServer();
    server.capabilities = { "host.link-beat": { state: "available", via: "host" } };
    const { client, fire, clock } = await openStallable(server);
    const reports: OutageReport[] = [];
    client.onOutage((report) => reports.push(report));
    const states: string[] = [];
    client.onConnectionState((event) => states.push(event.state));
    const first = server.connections[0];
    // The link dies without closing: nothing more comes on it, not even a beat.
    if (first !== undefined) server.silent.add(first);
    const look = async (ms: number) => {
      for (let at = 0; at < ms; at += 1_000) {
        clock.now += 1_000;
        fire();
        await turns(10);
      }
    };
    await look(6_000);
    expect(server.connections).toHaveLength(1);
    await look(1_000); // 7 s silent: a spare, welcomed and kept ready beside the link
    expect(server.connections).toHaveLength(2);
    expect(client.connectionState).toBe("open");
    expect(first?.socket.closed).toBe(false);
    await look(4_000); // 11 s: the link is taken for dead, and the spare is the link at once
    expect(first?.socket.closed).toBe(true);
    expect(server.connections).toHaveLength(2);
    expect(client.connectionState).toBe("open");
    await eventually(() => reports.length === 1);
    expect(reports[0]).toMatchObject({ cause: "no-answer", spare: true, tries: 1 });
    // The spare was ready: the link is never shown dropping.
    expect(states).not.toContain("reconnecting");
    client.dispose();
  });

  test("a spare's own messages are read while it waits: what comes once it is the link is packed against them", async () => {
    const server = new FakeServer();
    server.capabilities = { "host.link-beat": { state: "available", via: "host" } };
    const { client, fire, clock } = await openStallable(server, true);
    const first = server.connections[0];
    if (first !== undefined) server.silent.add(first);
    const look = async (ms: number) => {
      for (let at = 0; at < ms; at += 1_000) {
        clock.now += 1_000;
        fire();
        await turns(10);
      }
    };
    await look(7_000);
    expect(server.connections).toHaveLength(2);
    server.current().socket.deliver({
      type: "event",
      stream: LINK_BEAT_STREAM,
      seq: 1,
      payload: {},
    });
    await look(4_000);
    expect(first?.socket.closed).toBe(true);
    expect(await client.port(AppPort).health({})).toEqual({ status: "ok" });
    expect(server.connections).toHaveLength(2);
    client.dispose();
  });

  test("a link at rest behind other apps is told so, allowed the longer silence its server keeps, and told on a new link too", async () => {
    const server = new FakeServer();
    server.capabilities = {
      "host.link-beat": { state: "available", via: "host" },
      "host.link-rest": { state: "available", via: "host" },
    };
    const { client, fire, clock } = await openStallable(server);
    const told = (at: number) =>
      server.connections[at]?.received.flatMap((frame) =>
        frame.type === "call" && frame.method === "restLink" ? [frame.args] : [],
      );
    const look = async (ms: number, step: number) => {
      for (let at = 0; at < ms; at += step) {
        clock.now += step;
        fire();
        await turns(10);
      }
    };
    client.rest(true);
    client.rest(true);
    await turns(10);
    expect(told(0)).toEqual([{ resting: true }]);
    const first = server.connections[0];
    if (first === undefined) throw new Error("no link");
    server.silent.add(first);
    // Dead for a link in use, and what a server that lets it rest leaves it at: a beat every 45 s.
    await look(75_000, 15_000);
    expect(server.connections).toHaveLength(1);
    expect(first.socket.closed).toBe(false);
    await look(45_000, 15_000); // two of those beats missed: dead
    expect(first.socket.closed).toBe(true);
    await eventually(() => client.connectionState === "open");
    await turns(10);
    // The new link is one at rest too, until the app is back; then a quiet one is dead as soon as before.
    expect(told(server.connections.length - 1)).toEqual([{ resting: true }]);
    client.rest(false);
    await turns(10);
    const last = server.connections.at(-1);
    if (last === undefined) throw new Error("no link");
    expect(told(server.connections.length - 1)).toEqual([{ resting: true }, { resting: false }]);
    server.silent.add(last);
    await look(12_000, 1_000);
    expect(last.socket.closed).toBe(true);
    client.dispose();
  });

  test("an older server is not asked to let a link rest, and its silence is judged as ever", async () => {
    const server = new FakeServer();
    server.capabilities = { "host.link-beat": { state: "available", via: "host" } };
    const { client, fire, clock } = await openStallable(server);
    client.rest(true);
    await turns(10);
    const first = server.connections[0];
    if (first === undefined) throw new Error("no link");
    expect(first.received.some((frame) => frame.type === "call")).toBe(false);
    server.silent.add(first);
    for (let at = 0; at < 12; at += 1) {
      clock.now += 1_000;
      fire();
      await turns(10);
    }
    expect(first.socket.closed).toBe(true);
    client.dispose();
  });

  test("a link bringing a large message the server announced is busy, not silent, until it should have come", async () => {
    const server = new FakeServer();
    server.capabilities = { "host.link-beat": { state: "available", via: "host" } };
    const { client, fire, clock } = await openStallable(server);
    const look = async (ms: number) => {
      for (let at = 0; at < ms; at += 1_000) {
        clock.now += 1_000;
        fire();
        await turns(10);
      }
    };
    const first = server.connections[0];
    if (first === undefined) throw new Error("no link");
    // 200 KB announced on a link whose speed is not measured yet (16 KB/s): about 20 s of bringing it.
    server.emit(LINK_BEAT_STREAM, 1, { coming: 200 * 1024 }, first);
    server.silent.add(first);
    await look(20_000);
    expect(server.connections).toHaveLength(1);
    expect(first.socket.closed).toBe(false);
    // Past its time, silence counts: a spare, and the link is taken for dead once silent past its limit.
    await look(12_000);
    expect(first.socket.closed).toBe(true);
    expect(client.connectionState).toBe("open");
    client.dispose();
  });

  test("once an announced message has come, the link's silence counts from it again", async () => {
    const server = new FakeServer();
    server.capabilities = { "host.link-beat": { state: "available", via: "host" } };
    const { client, fire, clock } = await openStallable(server);
    const look = async (ms: number) => {
      for (let at = 0; at < ms; at += 1_000) {
        clock.now += 1_000;
        fire();
        await turns(10);
      }
    };
    const first = server.connections[0];
    if (first === undefined) throw new Error("no link");
    server.emit(LINK_BEAT_STREAM, 1, { coming: 200 * 1024 }, first);
    server.emit("A0.app/elsewhere", 1, "x".repeat(70 * 1024), first);
    await turns(10);
    server.silent.add(first);
    await look(12_000); // silent 12 s after the message came: dead
    expect(first.socket.closed).toBe(true);
    client.dispose();
  });

  test("a link lost while its streams are taken up, with a spare in its place at once, keeps the streams", async () => {
    const server = new FakeServer();
    server.capabilities = { "host.link-beat": { state: "available", via: "host" } };
    const { client, fire, clock } = await openStallable(server);
    const heard: string[] = [];
    await client.subscribe(EventPort, "updated", {
      scope: "thread-1",
      onEvent: ({ value }) => heard.push(value),
    });
    const resyncs: string[] = [];
    client.onResync(({ reason }) => resyncs.push(reason));
    /** The link dies without closing; a spare takes its place. */
    const dies = async () => {
      const before = server.connections.filter(({ socket }) => socket.closed).length;
      server.silent.add(server.current());
      for (let at = 0; at < 20; at += 1) {
        if (server.connections.filter(({ socket }) => socket.closed).length > before) return;
        clock.now += 1_000;
        fire();
        await turns(10);
      }
      throw new Error("no spare took over");
    };
    server.holdNextSubscribe = true;
    await dies();
    expect(server.heldSubscribes).toHaveLength(1);
    await dies();
    await turns(20);
    expect(client.connectionState).toBe("open");
    server.emit("A0.testEvents/updated/thread-1", 1, { value: "news" });
    await turns(10);
    expect(heard).toEqual(["news"]);
    expect(resyncs).toEqual([]);
    client.dispose();
  });

  test("a list that was loading as the laptop was closed is asked for again once awake", async () => {
    const server = new FakeServer();
    const { client, clock } = await openStallable(server);
    server.holdNextHealth = true;
    const loading = client.port(AppPort).health({});
    await turns(10);
    clock.now += 8 * 60 * 60_000;
    client.reconnectNow("away");
    expect(await loading).toEqual({ status: "ok" });
    client.dispose();
  });

  test("on a bad link a silent link whose spare is not welcomed is kept, and a frame on it closes the spare", async () => {
    const server = new FakeServer();
    server.capabilities = { "host.link-beat": { state: "available", via: "host" } };
    const { client, fire, stallNext, clock } = await openStallable(server);
    const look = async (ms: number) => {
      for (let at = 0; at < ms; at += 1_000) {
        clock.now += 1_000;
        fire();
        await turns(10);
      }
    };
    stallNext(); // the spare stalls as the link does
    await look(7_000);
    expect(server.connections).toHaveLength(2);
    await look(10_000); // 17 s silent, past the limit: still kept, the spare has nothing better
    expect(server.connections[0]?.socket.closed).toBe(false);
    expect(client.connectionState).toBe("open");
    server.emit(LINK_BEAT_STREAM, 1, null, server.connections[0]); // the link was only slow
    await turns(10);
    expect(server.connections[1]?.socket.closed).toBe(true);
    expect(server.connections[0]?.socket.closed).toBe(false);
    client.dispose();
  });

  test("a spare whose handshake gets nowhere is made anew, each time after twice as long", async () => {
    const server = new FakeServer();
    server.capabilities = { "host.link-beat": { state: "available", via: "host" } };
    const { client, fire, stallNext, clock } = await openStallable(server);
    const first = server.connections[0] as (typeof server.connections)[number];
    server.silent.add(first);
    const look = async (seconds: number) => {
      for (let at = 0; at < seconds; at += 1) {
        clock.now += 1_000;
        fire();
        await turns(20);
      }
    };
    stallNext({ opens: false });
    stallNext({ opens: false });
    await look(7); // silent: a spare goes out into a dead line
    expect(server.connections).toHaveLength(2);
    await look(2);
    expect(server.connections).toHaveLength(2);
    await look(1); // three seconds: another in its place
    expect(server.connections).toHaveLength(3);
    expect(server.connections[1]?.socket.closed).toBe(true);
    await look(5);
    expect(server.connections).toHaveLength(3);
    await look(1); // six more: another, and the line is back
    expect(server.connections).toHaveLength(4);
    await look(1);
    expect(first.socket.closed).toBe(true);
    expect(server.connections[3]?.socket.closed).toBe(false);
    expect(client.connectionState).toBe("open");
    client.dispose();
  });

  describe("a link that works one way only", () => {
    const beats = async () => {
      const server = new FakeServer();
      server.capabilities = { "host.link-beat": { state: "available", via: "host" } };
      const stallable = await openStallable(server);
      const { fire, clock } = stallable;
      const first = server.connections[0] as (typeof server.connections)[number];
      let beat = 0;
      /** Time goes by, a second at a time; the server's beats keep coming on the first link. */
      const look = async (seconds: number) => {
        for (let at = 0; at < seconds; at += 1) {
          clock.now += 1_000;
          beat += 1;
          server.emit(LINK_BEAT_STREAM, beat, null, first);
          fire();
          await turns(20);
        }
      };
      return { ...stallable, server, first, look };
    };
    /** What a connection was asked, by method. */
    const asked = (connection: { readonly received: readonly object[] } | undefined) =>
      connection?.received.flatMap((frame) => ("method" in frame ? [String(frame.method)] : []));

    test("its calls go over a new one once it does not answer, though the server's beats keep coming", async () => {
      const { client, server, first, look } = await beats();
      const reports: OutageReport[] = [];
      client.onOutage((report) => reports.push(report));
      const states: string[] = [];
      client.onConnectionState((event) => states.push(event.state));
      // What the page sends gets nowhere from here on; what the server sends still comes.
      server.silent.add(first);
      const answered = settle(client.port(AppPort).serverInfo({}));
      await turns(10);
      await look(2);
      expect(asked(first)).toEqual(["serverInfo"]);
      await look(1); // three seconds without an answer: the link is asked whether it carries
      expect(asked(first)).toEqual(["serverInfo", "health"]);
      expect(server.connections).toHaveLength(1);
      await look(3); // nor does that get an answer: a spare, which is the link once it is welcomed
      expect(server.connections).toHaveLength(2);
      expect(first.socket.closed).toBe(true);
      await look(1);
      expect(asked(server.connections[1])).toEqual(["serverInfo"]);
      expect(answered.settled).toBe(true);
      expect(reports[0]).toMatchObject({ cause: "no-answer", spare: true });
      expect(states).not.toContain("reconnecting");
      client.dispose();
    });

    test("one that answers is kept, however long a call of its own takes", async () => {
      const { client, server, first, look } = await beats();
      // The fake server never answers this one: a slow read. The link answers what it is asked meanwhile.
      const slow = settle(client.port(AppPort).capabilities({}));
      await look(30);
      expect(asked(first)).toEqual(["capabilities", "health"]);
      expect(server.connections).toHaveLength(1);
      expect(slow.settled).toBe(false);
      client.dispose();
    });

    test("a late answer from before does not keep it while what was asked since has none", async () => {
      const { client, server, first, fire, stallNext, look, clock } = await beats();
      server.holdNextHealth = true;
      const before = settle(client.port(AppPort).health({}));
      await turns(10);
      server.silent.add(first);
      const since = settle(client.port(AppPort).serverInfo({}));
      await turns(10);
      // The line is dead: the spare gets nowhere either.
      stallNext();
      for (let at = 0; at < 8; at += 1) {
        clock.now += 1_000;
        fire();
        await turns(20);
      }
      expect(server.connections).toHaveLength(2);
      const spare = server.connections[1] as (typeof server.connections)[number];
      // It is back, on its way here first: the answer that waited in it comes, and the spare is kept.
      server.answerHeldHealth();
      await turns(10);
      expect(before.settled).toBe(true);
      expect(spare.socket.closed).toBe(false);
      // The spare is welcomed. What was asked since may stand right behind that answer: a moment more.
      server.silent.delete(spare);
      spare.socket.deliver({
        type: "welcome",
        protocol: APP_PROTOCOL,
        instanceId: server.instanceId,
        serverVersion: "test-server",
        omp: null,
        capabilities: server.capabilities,
      } as ServerFrame);
      await turns(20);
      expect(first.socket.closed).toBe(false);
      await look(2);
      expect(first.socket.closed).toBe(false);
      await look(1);
      expect(first.socket.closed).toBe(true);
      await look(1);
      expect(asked(spare)).toEqual(["serverInfo"]);
      expect(since.settled).toBe(true);
      client.dispose();
    });

    test("is kept while a call that is not made twice waits on it, and while a large one is still going out", async () => {
      const { client, server, first, look } = await beats();
      server.silent.add(first);
      const once = settle(client.port(AppPort).requestOmpUpdate({}));
      await look(12);
      expect(server.connections).toHaveLength(1);
      expect(first.socket.closed).toBe(false);
      expect(once.settled).toBe(false);
      client.dispose();

      const large = await beats();
      large.server.silent.add(large.first);
      // 200 KB up a slow line take 25 s: until then nothing says that it is stuck.
      settle(
        large.client.port(AppPort).reportClientLog({ lines: ["x".repeat(200 * 1024)] } as never),
      );
      await large.look(24);
      expect(asked(large.first)?.filter((method) => method === "health")).toEqual([]);
      large.client.dispose();
    });
  });

  test("nudge sends a reconnect that waits for its next try at once, and leaves an open link alone", async () => {
    const server = new FakeServer();
    const client = createAppClient({
      url: "ws://127.0.0.1:4317/ws",
      token: "test-token",
      webSocketFactory: server.connectFactory(),
      // The next try waits a minute: only a nudge can start it within the test.
      timers: { setTimeout: (handler) => handler, clearTimeout() {} },
      reconnect: { baseDelayMs: 60_000, maxDelayMs: 60_000 },
    });
    await eventually(() => client.connectionState === "open");
    client.nudge();
    await turns(20);
    expect(server.connections).toHaveLength(1);
    server.closeCurrent();
    await eventually(() => client.connectionState === "reconnecting");
    client.nudge();
    await eventually(() => client.connectionState === "open");
    expect(server.connections).toHaveLength(2);
    client.dispose();
  });

  test("nudge replaces a try that has gone 2 seconds without a welcome, and not a younger one", async () => {
    const server = new FakeServer();
    const { client, fire, stallNext, clock } = await openStallable(server);
    stallNext();
    server.closeCurrent();
    fire();
    await eventually(() => server.connections.length === 2);
    clock.now += 1_000;
    client.nudge();
    await turns(20);
    expect(server.connections).toHaveLength(2);
    clock.now += 1_500;
    client.nudge();
    expect(server.connections[1]?.socket.closed).toBe(true);
    await eventually(() => server.connections.length === 3 && client.connectionState === "open");
    client.dispose();
  });

  test("Reconnect now pressed again and again lets a try under way finish", async () => {
    const server = new FakeServer();
    const { client, fire, stallNext, clock } = await openStallable(server);
    stallNext();
    server.closeCurrent();
    fire();
    await eventually(() => server.connections.length === 2);
    for (let press = 0; press < 3; press += 1) {
      clock.now += 500;
      client.reconnectNow();
      await turns(20);
    }
    expect(server.connections).toHaveLength(2);
    expect(server.connections[1]?.socket.closed).toBe(false);
    // One that got nowhere for longer is replaced.
    clock.now += 1_000;
    client.reconnectNow();
    await eventually(() => server.connections.length === 3 && client.connectionState === "open");
    client.dispose();
  });

  test("reports an outage once the new link's streams are resumed: why, how long, and how many tries", async () => {
    const server = new FakeServer();
    const { client, fire, clock } = await openStallable(server);
    const one = client.subscribe(EventPort, "updated", { scope: ThreadId.parse("thread-1") });
    const two = client.subscribe(EventPort, "updated", { scope: ThreadId.parse("thread-2") });
    await Promise.all([one, two]);
    const reports: OutageReport[] = [];
    client.onOutage((report) => reports.push(report));
    server.current().socket.onclose?.({ code: 1006, reason: "" });
    clock.now += 250;
    fire();
    await eventually(() => reports.length === 1);
    expect(reports[0]).toEqual({
      cause: "closed",
      closeCode: 1006,
      toWelcomeMs: 250,
      outageMs: 250,
      tries: 1,
      failedTries: 0,
      stalledTries: 0,
      openMs: 0,
      welcomeMs: 0,
      streams: 2,
      slowestStream: "A0.testEvents/updated",
      slowestMs: 0,
      resumeMs: 0,
      quietMs: 0,
    });
    // Its trace is one the server takes (its tags in their allowed form), naming the slowest stream.
    const trace = linkTrace(reports[0] as OutageReport, ["browser", "chromium"]);
    expect(ClientTraceReport.safeParse(trace).success).toBe(true);
    expect(trace.supported).toContain("slowest-a0-testevents-updated");
    // A link a check found dead says so.
    client.reconnectNow("no-answer");
    await eventually(() => reports.length === 2);
    expect(reports[1]).toMatchObject({ cause: "no-answer", tries: 1 });
    client.dispose();
  });

  test("a check whose answer is late while frames still come keeps the link; one that brings nothing replaces it", async () => {
    const server = new FakeServer();
    const { client, fire, clock } = await openStallable(server);
    await client.subscribe(EventPort, "updated", { scope: ThreadId.parse("thread-1") });
    const reports: OutageReport[] = [];
    client.onOutage((report) => reports.push(report));
    const stream = [...server.current().subscriptions][0];
    if (stream === undefined) throw new Error("no subscription");
    const first = server.current();
    // A slow link (a plane's Wi-Fi, a reply downloading ahead of the answer): frames come, the answer is late.
    server.holdNextHealth = true;
    const slow = client.checkLink(4_000);
    await eventually(() => calls(first, "health").length === 1);
    clock.now += 3_000;
    server.emit(stream, 1, { value: "still here" });
    await turns(10);
    clock.now += 2_500;
    fire();
    expect(await slow).toBe(true);
    expect(server.current()).toBe(first);
    // A dead link: nothing at all comes in time. It is replaced, and the report says how long the check waited.
    server.holdNextHealth = true;
    const dead = client.checkLink(4_000);
    await eventually(() => calls(first, "health").length === 2);
    clock.now += 4_500;
    fire();
    expect(await dead).toBe(false);
    await eventually(() => reports.length === 1);
    expect(reports[0]).toMatchObject({ cause: "no-answer", quietMs: 7_000, waitedMs: 4_500 });
    client.dispose();
  });

  test("after a reconnect, every stream is subscribed again at once, not one after another", async () => {
    const server = new FakeServer();
    const client = await openClient(server);
    await client.subscribe(EventPort, "updated", { scope: ThreadId.parse("thread-1") });
    await client.subscribe(EventPort, "updated", { scope: ThreadId.parse("thread-2") });
    server.holdNextSubscribe = true;
    server.closeCurrent();
    await eventually(
      () =>
        server.connections.length === 2 &&
        server.current().received.filter((frame) => frame.type === "subscribe").length === 2,
    );
    // The first is still unanswered: the second went without waiting for it.
    expect(server.heldSubscribes).toHaveLength(1);
    server.answerHeldSubscribe(false);
    client.dispose();
  });
});
