import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { brotliCompressSync, brotliDecompressSync, inflateRawSync } from "node:zlib";
import { createAppClient, type WebSocketLike } from "@omp-app/client";
import {
  AppFailure,
  AppPort,
  CapabilityMap,
  definePort,
  LINK_BEAT_EVERY_MS,
  LINK_BEAT_STREAM,
  LINK_COMING_MIN_BYTES,
  LINK_SILENCE_LIMIT_SECONDS,
  PING_PATH,
  PREVIEW_PATH,
  REST_BEAT_EVERY_MS,
  ServerFrame,
  serializeFrame,
  streamKey,
  WelcomeFrame,
} from "@omp-app/contracts";
import { z } from "zod";

import { Dispatcher, type DispatcherSocket } from "./dispatcher";
import { launchTokenDigest } from "./launch-history";
import { LINK_BEAT_LOOK_MS, LinkBeat } from "./link-beat";
import { removeTree } from "./modules/A1/fs/remove-tree";
import {
  createPortRegistry,
  type PortHandlerContext,
  type PortRegistration,
} from "./registry/ports";
import { EventReplayHub } from "./replay";
import { authorizeWebSocketUpgrade, createAppServer } from "./server";

const TestPort = definePort({
  name: "A0.test",
  methods: {
    echo: {
      args: z.object({ value: z.string().min(1) }).strict(),
      result: z.object({ echoed: z.string() }).strict(),
    },
    fail: {
      args: z.null(),
      result: z.null(),
    },
    internal: {
      args: z.null(),
      result: z.null(),
    },
    invalidResult: {
      args: z.null(),
      result: z.object({ ok: z.literal(true) }).strict(),
    },
    wait: {
      args: z.null(),
      result: z.null(),
    },
  },
  events: {
    changed: {
      payload: z.object({ value: z.string() }).strict(),
    },
  },
});

type TestSocket = DispatcherSocket & {
  readonly frames: ServerFrame[];
  readonly closed: { code: number; reason: string }[];
};

function createSocket(id: string): TestSocket {
  const frames: ServerFrame[] = [];
  const closed: { code: number; reason: string }[] = [];
  return {
    id,
    frames,
    closed,
    send(frame) {
      frames.push(frame);
    },
    close(code, reason) {
      closed.push({ code, reason });
    },
  };
}

function createWelcome() {
  return WelcomeFrame.parse({
    type: "welcome",
    protocol: "omp-app/1",
    instanceId: "instance-1",
    serverVersion: "test",
    omp: null,
    capabilities: CapabilityMap.parse({}),
    harnesses: [{ id: "omp", name: "omp", version: null }],
  });
}

function registration(): PortRegistration {
  const handlers = {
    echo: async (args: unknown) => ({
      echoed: TestPort.methods.echo.args.parse(args).value,
    }),
    fail: async () => {
      throw new AppFailure({ code: "permission", message: "blocked", retryable: false });
    },
    internal: async () => {
      throw new Error("secret should not cross the boundary");
    },
    invalidResult: async () => 42,
    wait: async (_args: unknown, context: PortHandlerContext) =>
      await new Promise<null>((_resolve, reject) => {
        context.signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  };
  return { port: TestPort, handlers };
}

function createDispatcher(limit = 2): { dispatcher: Dispatcher } {
  const registry = createPortRegistry([registration()]);
  const replay = new EventReplayHub(limit);
  return {
    dispatcher: new Dispatcher({ registry, replay, welcome: createWelcome() }),
  };
}

function hello(session: { receive(frame: string): void }): void {
  session.receive(
    serializeFrame({
      type: "hello",
      protocols: ["omp-app/1"],
      client: { name: "test-client", version: "1.0.0" },
    }),
  );
}

function resultFrames(socket: TestSocket): Extract<ServerFrame, { type: "result" }>[] {
  return socket.frames.filter(
    (frame): frame is Extract<ServerFrame, { type: "result" }> => frame.type === "result",
  );
}

function eventFrames(socket: TestSocket): Extract<ServerFrame, { type: "event" }>[] {
  return socket.frames.filter(
    (frame): frame is Extract<ServerFrame, { type: "event" }> => frame.type === "event",
  );
}

const settle = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe("A0.6 dispatcher", () => {
  test("welcomes, validates args/results and maps AppFailure or unknown errors", async () => {
    const { dispatcher } = createDispatcher();
    const socket = createSocket("connection-1");
    const session = dispatcher.open(socket);
    hello(session);
    expect(socket.frames[0]).toMatchObject({
      type: "welcome",
      instanceId: "instance-1",
      harnesses: [{ id: "omp" }],
    });

    session.receive(
      JSON.stringify({
        type: "call",
        id: "echo-1",
        port: "A0.test",
        method: "echo",
        args: { value: "hello" },
      }),
    );
    session.receive(
      JSON.stringify({
        type: "call",
        id: "bad-args",
        port: "A0.test",
        method: "echo",
        args: {},
      }),
    );
    session.receive(
      JSON.stringify({
        type: "call",
        id: "app-failure",
        port: "A0.test",
        method: "fail",
        args: null,
      }),
    );
    session.receive(
      JSON.stringify({
        type: "call",
        id: "internal",
        port: "A0.test",
        method: "internal",
        args: null,
      }),
    );
    session.receive(
      JSON.stringify({
        type: "call",
        id: "invalid-result",
        port: "A0.test",
        method: "invalidResult",
        args: null,
      }),
    );
    await settle();

    const results = resultFrames(socket);
    expect(results.find((frame) => frame.id === "echo-1")).toMatchObject({
      type: "result",
      id: "echo-1",
      ok: true,
      value: { echoed: "hello" },
    });
    expect(results.find((frame) => frame.id === "bad-args")).toMatchObject({
      ok: false,
      error: { code: "invalid_args" },
    });
    expect(results.find((frame) => frame.id === "app-failure")).toMatchObject({
      ok: false,
      error: { code: "permission", message: "blocked" },
    });
    const internal = results.find((frame) => frame.id === "internal");
    expect(internal).toMatchObject({ ok: false, error: { code: "internal" } });
    expect(JSON.stringify(internal)).not.toContain("secret should not cross the boundary");
    expect(results.find((frame) => frame.id === "invalid-result")).toMatchObject({
      ok: false,
      error: { code: "internal" },
    });
  });

  test("cancels a running handler through its AbortSignal", async () => {
    const { dispatcher } = createDispatcher();
    const socket = createSocket("connection-2");
    const session = dispatcher.open(socket);
    hello(session);
    session.receive(
      JSON.stringify({ type: "call", id: "wait-1", port: "A0.test", method: "wait", args: null }),
    );
    session.receive(JSON.stringify({ type: "cancel", id: "wait-1" }));
    await settle();

    expect(resultFrames(socket).find((frame) => frame.id === "wait-1")).toMatchObject({
      ok: false,
      error: { code: "cancelled" },
    });
  });

  test("replays retained events and reports stale cursors as conflict", () => {
    const { dispatcher } = createDispatcher(2);
    const stream = streamKey(TestPort.name, "changed", "thread-1");
    const firstSocket = createSocket("connection-3");
    const first = dispatcher.open(firstSocket);
    hello(first);
    first.receive(JSON.stringify({ type: "subscribe", id: "sub-1", stream }));
    dispatcher.publish(stream, { value: "one" });
    dispatcher.publish(stream, { value: "two" });
    dispatcher.publish(stream, { value: "three" });
    expect(eventFrames(firstSocket).map((frame) => frame.seq)).toEqual([1, 2, 3]);

    const resumedSocket = createSocket("connection-4");
    const resumed = dispatcher.open(resumedSocket);
    hello(resumed);
    resumed.receive(JSON.stringify({ type: "subscribe", id: "sub-2", stream, afterSeq: 1 }));
    expect(eventFrames(resumedSocket).map((frame) => frame.seq)).toEqual([2, 3]);
    expect(resultFrames(resumedSocket).find((frame) => frame.id === "sub-2")).toMatchObject({
      ok: true,
    });

    const staleSocket = createSocket("connection-5");
    const stale = dispatcher.open(staleSocket);
    hello(stale);
    stale.receive(JSON.stringify({ type: "subscribe", id: "sub-3", stream, afterSeq: 0 }));
    expect(resultFrames(staleSocket).find((frame) => frame.id === "sub-3")).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
  });

  test("rejects malformed protocol frames and unknown event streams", () => {
    const { dispatcher } = createDispatcher();
    const socket = createSocket("connection-6");
    const session = dispatcher.open(socket);
    session.receive("not-json");
    expect(socket.closed).toEqual([{ code: 1002, reason: "Invalid app protocol frame" }]);

    const secondSocket = createSocket("connection-7");
    const second = dispatcher.open(secondSocket);
    hello(second);
    second.receive(
      JSON.stringify({
        type: "subscribe",
        id: "missing-stream",
        stream: "A0.test/missing/thread-1",
      }),
    );
    expect(resultFrames(secondSocket).find((frame) => frame.id === "missing-stream")).toMatchObject(
      {
        ok: false,
        error: { code: "not_found" },
      },
    );
  });

  test("a name every object has (toString, constructor) is no port's method: unknown, and the connection goes on", async () => {
    const { dispatcher } = createDispatcher();
    const socket = createSocket("connection-8");
    const session = dispatcher.open(socket);
    hello(session);
    for (const method of ["toString", "constructor", "hasOwnProperty"]) {
      session.receive(
        JSON.stringify({ type: "call", id: method, port: "A0.test", method, args: null }),
      );
    }
    session.receive(
      JSON.stringify({
        type: "call",
        id: "echo",
        port: "A0.test",
        method: "echo",
        args: { value: "still here" },
      }),
    );
    await settle();
    expect(
      resultFrames(socket).map((frame) => [frame.id, frame.ok ? "ok" : frame.error.code]),
    ).toEqual([
      ["toString", "not_found"],
      ["constructor", "not_found"],
      ["hasOwnProperty", "not_found"],
      ["echo", "ok"],
    ]);
    expect(socket.closed).toEqual([]);
  });

  test("tells every port which connection closed, exactly once, and a failing port stops no other", async () => {
    const released: string[] = [];
    const failing: PortRegistration = {
      ...registration(),
      onConnectionClosed: () => {
        throw new Error("could not release");
      },
    };
    const second: PortRegistration = {
      port: { ...TestPort, name: "A0.second" as typeof TestPort.name },
      handlers: registration().handlers,
      onConnectionClosed: async (connectionId) => {
        released.push(connectionId);
      },
    };
    const registry = createPortRegistry([failing, second]);
    const dispatcher = new Dispatcher({
      registry,
      replay: new EventReplayHub(2),
      welcome: createWelcome(),
    });
    const errors: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args);
    };
    try {
      const session = dispatcher.open(createSocket("connection-7"));
      hello(session);
      session.close();
      session.close();
      await new Promise((done) => setTimeout(done, 20));
    } finally {
      console.error = original;
    }
    expect(released).toEqual(["connection-7"]);
    expect(errors).toHaveLength(1);
    expect(String(errors[0]?.[0])).toContain("could not release a closed connection");
  });
});

describe("A0.6 upgrade and static serving", () => {
  test("closes bad token and Origin after upgrade, while rejecting bad Host before upgrade", async () => {
    const request = (token: string, origin: string, host = "127.0.0.1:4317") =>
      new Request(`http://127.0.0.1:4317/ws?token=${token}`, {
        headers: { origin, host },
      });
    expect(
      authorizeWebSocketUpgrade(request("wrong", "http://allowed.test"), {
        token: "right",
        origins: ["http://allowed.test"],
        port: 4317,
      }),
    ).toEqual({ closeCode: 4401, reason: "invalid token" });
    expect(
      authorizeWebSocketUpgrade(request("right", "http://denied.test"), {
        token: "right",
        origins: ["http://allowed.test"],
        port: 4317,
      }),
    ).toEqual({ closeCode: 4403, reason: "origin not allowed" });
    expect(
      authorizeWebSocketUpgrade(request("right", "http://allowed.test", "evil.test:4317"), {
        token: "right",
        origins: ["http://allowed.test"],
        port: 4317,
      }),
    ).toMatchObject({ status: 403 });
    expect(
      authorizeWebSocketUpgrade(request("right", "http://allowed.test"), {
        token: "right",
        origins: ["http://allowed.test"],
        port: 4317,
      }),
    ).toEqual({ deviceId: null });
  });

  test("with a remote origin, lets that address's Host and Origin in besides loopback, and nothing else", () => {
    const remote = { origin: "https://omp.example.com", host: "omp.example.com" };
    const policy = {
      token: "right",
      port: 4317,
      remote,
      deviceForKey: (key: string) => (key === "paired-key" ? "device-1" : undefined),
    };
    const request = (origin: string, host: string, query = "device=paired-key") =>
      new Request(`http://127.0.0.1:4317/ws?${query}`, { headers: { origin, host } });

    // Through a proxy that passes the browser's Host and Origin on (Tailscale Serve, Caddy): a paired device is in.
    expect(
      authorizeWebSocketUpgrade(request("https://omp.example.com", "omp.example.com"), policy),
    ).toEqual({ deviceId: "device-1" });
    // Through one that sends its own loopback Host (nginx's default): the Origin still names the address.
    expect(
      authorizeWebSocketUpgrade(request("https://omp.example.com", "127.0.0.1:4317"), policy),
    ).toEqual({ deviceId: "device-1" });
    // The loopback page still works.
    expect(
      authorizeWebSocketUpgrade(request("http://127.0.0.1:4317", "127.0.0.1:4317"), policy),
    ).toEqual({ deviceId: "device-1" });
    // Another name, plain HTTP for the same name, or a page on another site are turned away.
    expect(
      authorizeWebSocketUpgrade(request("https://omp.example.com", "other.example.com"), policy),
    ).toMatchObject({ status: 403 });
    expect(
      authorizeWebSocketUpgrade(request("http://omp.example.com", "omp.example.com"), policy),
    ).toEqual({ closeCode: 4403, reason: "origin not allowed" });
    expect(
      authorizeWebSocketUpgrade(request("https://evil.example", "omp.example.com"), policy),
    ).toEqual({ closeCode: 4403, reason: "origin not allowed" });
    // Without a remote origin, that host is a bad Host.
    expect(
      authorizeWebSocketUpgrade(request("https://omp.example.com", "omp.example.com"), {
        token: "right",
        port: 4317,
      }),
    ).toMatchObject({ status: 403 });
  });

  test("says a token an earlier start printed is expired, and a token never printed is invalid", () => {
    const request = (token: string) =>
      new Request(`http://127.0.0.1:4317/ws?token=${token}`, {
        headers: { origin: "http://allowed.test", host: "127.0.0.1:4317" },
      });
    const policy = {
      token: "right",
      origins: ["http://allowed.test"],
      port: 4317,
      earlierLaunchTokens: new Set([launchTokenDigest("printed-by-an-earlier-start")]),
    };
    expect(authorizeWebSocketUpgrade(request("printed-by-an-earlier-start"), policy)).toEqual({
      closeCode: 4401,
      reason: "expired token",
    });
    expect(authorizeWebSocketUpgrade(request("never-printed"), policy)).toEqual({
      closeCode: 4401,
      reason: "invalid token",
    });
    expect(authorizeWebSocketUpgrade(request("right"), policy)).toEqual({ deviceId: null });
  });

  test("the printed token counts on this computer only: through a proxy such as `tailscale serve` it lets nothing in", () => {
    const request = (headers: Record<string, string> = {}) =>
      new Request("http://127.0.0.1:4317/ws?token=right", {
        headers: { origin: "http://127.0.0.1:4317", host: "127.0.0.1:4317", ...headers },
      });
    const policy = { token: "right", origins: ["http://127.0.0.1:4317"], port: 4317 };
    expect(authorizeWebSocketUpgrade(request(), policy)).toEqual({ deviceId: null });
    // `tailscale serve` sets both on everything it passes on, whatever Host and Origin the other computer chose.
    const proxied: Record<string, string>[] = [
      { "x-forwarded-for": "100.64.0.7" },
      { "x-forwarded-host": "127.0.0.1:4317" },
    ];
    for (const headers of proxied) {
      expect(authorizeWebSocketUpgrade(request(headers), policy)).toEqual({
        closeCode: 4401,
        reason: "not paired",
      });
    }
  });

  test("a large download whose reader stalls longer than Bun's default 10 s is not cut", async () => {
    const scratch = resolve(import.meta.dir, "../../../.data");
    await mkdir(scratch, { recursive: true });
    const root = await mkdtemp(join(scratch, "idle-download-"));
    const size = 20 * 1024 * 1024;
    const file = new Uint8Array(size);
    for (let at = 0; at < size; at += 65_536)
      crypto.getRandomValues(file.subarray(at, at + 65_536));
    await writeFile(join(root, "big.bin"), file);
    const app = createAppServer({ port: 0, uiRoot: root, origins: ["http://allowed.test"] });
    try {
      const got = await new Promise<number>((resolve) => {
        let bytes = 0;
        let paused = false;
        const socket = connect(app.port, "127.0.0.1", () =>
          socket.write(
            `GET /big.bin HTTP/1.1\r\nHost: 127.0.0.1:${app.port}\r\nConnection: close\r\n\r\n`,
          ),
        );
        socket.on("data", (chunk) => {
          bytes += chunk.length;
          // All of it (and the headers) came: done, whatever the connection does after.
          if (bytes > size) {
            socket.destroy();
            return;
          }
          if (paused || bytes < 2 * 1024 * 1024) return;
          // A slow link stalls: nothing is read for 12 s.
          paused = true;
          socket.pause();
          setTimeout(() => socket.resume(), 12_000);
        });
        socket.on("close", () => resolve(bytes));
      });
      expect(got).toBeGreaterThan(size);
    } finally {
      await app.stop();
      await removeTree(root);
    }
  }, 40_000);

  test("binds loopback, serves the new UI at the root and exposes a random token", async () => {
    const fixtures = `${import.meta.dir}/test-fixtures`;
    const app = createAppServer({
      port: 0,
      uiRoot: `${fixtures}/ui`,
      origins: ["http://allowed.test"],
    });
    try {
      expect(app.port).toBeGreaterThan(0);
      expect(app.url).toBe(`http://127.0.0.1:${app.port}`);
      expect(app.token.length).toBe(43);
      const response = await fetch(`${app.url}/`);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("v2 static fixture");
    } finally {
      await app.stop();
    }
  });
  test("a ping beside an app's link is answered with nothing, and kept by nobody on the way", async () => {
    const app = createAppServer({
      port: 0,
      uiRoot: `${import.meta.dir}/test-fixtures/ui`,
      origins: ["http://allowed.test"],
    });
    try {
      const answer = await fetch(`${app.url}${PING_PATH}`);
      expect(answer.status).toBe(204);
      expect(answer.headers.get("cache-control")).toBe("no-store");
      expect(await answer.text()).toBe("");
    } finally {
      await app.stop();
    }
  });

  test("refuses a page path that leaves the UI's folder, by either separator (Windows takes a backslash for one)", async () => {
    const app = createAppServer({
      port: 0,
      uiRoot: `${import.meta.dir}/test-fixtures/ui`,
      origins: ["http://allowed.test"],
    });
    try {
      for (const path of ["/..%2Fserver.ts", "/..%5Cserver.ts", "/assets/..%5C..%5Cserver.ts"]) {
        expect({ path, status: (await fetch(`${app.url}${path}`)).status }).toEqual({
          path,
          status: 400,
        });
      }
    } finally {
      await app.stop();
    }
  });
  test("sends the removed old UI's addresses (/old and everything under it) and the former /v2 ones on to the root, with their query", async () => {
    const fixtures = `${import.meta.dir}/test-fixtures`;
    const app = createAppServer({
      port: 0,
      uiRoot: `${fixtures}/ui`,
      origins: ["http://allowed.test"],
    });
    const answer = async (path: string) => {
      const response = await fetch(`${app.url}${path}`, { redirect: "manual" });
      return `${response.status} ${response.headers.get("location")}`;
    };
    try {
      expect(await (await fetch(`${app.url}/`)).text()).toContain("v2 static fixture");
      // The old UI is gone: its address and every address under it answer 308 to the root, the query kept.
      expect(await answer("/old")).toBe("308 /");
      expect(await answer("/old/")).toBe("308 /");
      expect(await answer("/old?folder=a")).toBe("308 /?folder=a");
      expect(await answer("/old/?folder=a")).toBe("308 /?folder=a");
      expect(await answer("/old/assets/x.js")).toBe("308 /");
      // Only `/old` and what is under it: another name that starts with it is an ordinary address.
      expect((await fetch(`${app.url}/older.html`)).status).toBe(404);
      expect(await answer("/v2?folder=a")).toBe("308 /?folder=a");
      expect(await answer("/v2/?folder=a")).toBe("308 /?folder=a");
      expect(await answer("/v2/assets/a.js")).toBe("308 /assets/a.js");
      // Never `//elsewhere.example/x`, which a browser takes for another site.
      expect(await answer("/v2//elsewhere.example/x")).toBe("308 /elsewhere.example/x");
      expect((await fetch(`${app.url}/missing.js`)).status).toBe(404);
    } finally {
      await app.stop();
    }
  });
  test("a download link is answered by the downloads it was given, on this server's own address only", async () => {
    const asked: string[] = [];
    const app = createAppServer({
      port: 0,
      uiRoot: `${import.meta.dir}/test-fixtures/ui`,
      origins: ["http://allowed.test"],
      downloads: {
        serve: async (_request, url) => {
          asked.push(url.pathname);
          return new Response("file bytes");
        },
      },
    });
    try {
      const at = `${app.url}/download/${"a".repeat(32)}`;
      const plain = await fetch(at);
      expect(await plain.text()).toBe("file bytes");
      expect(plain.headers.get("access-control-allow-origin")).toBeNull();
      // Another name for this computer (DNS rebinding): refused before the downloads are asked.
      const elsewhere = await fetch(at, { headers: { host: "evil.example" } });
      expect(elsewhere.status).toBe(403);
      expect(asked).toEqual([`/download/${"a".repeat(32)}`]);
    } finally {
      await app.stop();
    }
  });
  test("only the lite view may be framed: by the browser extensions' and VS Code's panels with no setting at all, and by the pages OMP_APP_FRAME_ANCESTORS names (#2843)", async () => {
    const fixtures = `${import.meta.dir}/test-fixtures`;
    const framing = async (url: string) => {
      const response = await fetch(url);
      return {
        status: response.status,
        page: (await response.text()).includes("v2 static fixture"),
        csp: response.headers.get("content-security-policy"),
        xfo: response.headers.get("x-frame-options"),
      };
    };
    // Whoever may frame it, the page itself takes pictures, styles and frames from this server alone.
    const loads =
      "img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data: blob:; frame-src 'self'; object-src 'none'";
    const refused = {
      status: 200,
      page: true,
      csp: `frame-ancestors 'none'; ${loads}`,
      xfo: "DENY",
    };
    const panels = "moz-extension: chrome-extension: vscode-webview: vscode-file:";
    const named = createAppServer({
      port: 0,
      uiRoot: `${fixtures}/ui`,
      origins: ["http://allowed.test"],
      frameAncestors: [
        "https://notes.tail1234.ts.net:8443",
        "http://127.0.0.1:9000",
        "moz-extension:",
      ],
    });
    const none = createAppServer({
      port: 0,
      uiRoot: `${fixtures}/ui`,
      origins: ["http://allowed.test"],
    });
    try {
      // The lite view is the new UI's page, which the panels and the named pages may frame (and no browser refuses for
      // X-Frame-Options); a panel named again is listed once.
      expect(await framing(`${named.url}/lite?theme=dark`)).toEqual({
        status: 200,
        page: true,
        csp: `frame-ancestors ${panels} https://notes.tail1234.ts.net:8443 http://127.0.0.1:9000; ${loads}`,
        xfo: null,
      });
      // With nothing named and nothing set, the panels still may.
      expect(await framing(`${none.url}/lite`)).toEqual({
        status: 200,
        page: true,
        csp: `frame-ancestors ${panels}; ${loads}`,
        xfo: null,
      });
      // Every other page of the app still refuses every frame.
      for (const app of [named, none]) {
        expect(await framing(`${app.url}/`)).toEqual(refused);
        expect((await framing(`${app.url}/assets/app-fixture.js`)).csp).toBe(
          `frame-ancestors 'none'; ${loads}`,
        );
      }
      // An HTML file is shown in a page with a rule of its own: nothing of the app's in reach, the network as anywhere.
      const preview = await fetch(`${none.url}${PREVIEW_PATH}`);
      expect(preview.status).toBe(200);
      expect(preview.headers.get("content-security-policy")).toBe("sandbox allow-scripts");
      expect(preview.headers.get("x-frame-options")).toBeNull();
    } finally {
      await named.stop();
      await none.stop();
    }
  });
  test("a built asset is kept for good and goes compressed, with its length said; the page is never kept", async () => {
    const root = await mkdtemp(join(tmpdir(), "omp-app-ui-"));
    const built = `export const built = ${JSON.stringify("omp-app ".repeat(200))};`;
    await mkdir(join(root, "assets"));
    await writeFile(join(root, "assets/app-1.js"), built);
    // The build puts a script there as brotli too; the style has none.
    await writeFile(join(root, "assets/app-1.js.br"), brotliCompressSync(built));
    await writeFile(join(root, "assets/app-1.css"), built);
    await writeFile(join(root, "index.html"), "<title>the page</title>");
    const app = createAppServer({ port: 0, uiRoot: root, origins: ["http://allowed.test"] });
    const get = (path: string, encoding: string) =>
      fetch(`${app.url}${path}`, { headers: { "Accept-Encoding": encoding }, decompress: false });
    /** The text of a compressed answer whose length was said, as a browser needs to know that it has all of it. */
    const unzipped = async (response: Response) => {
      const body = new Uint8Array(await response.arrayBuffer());
      expect(Number(response.headers.get("content-length"))).toBe(body.length);
      const brotli = response.headers.get("content-encoding") === "br";
      return new TextDecoder().decode(brotli ? brotliDecompressSync(body) : Bun.gunzipSync(body));
    };
    const forGood = "public, max-age=31536000, immutable";
    try {
      const smallest = await get("/assets/app-1.js", "gzip, deflate, br;q=0.9, zstd");
      expect(smallest.headers.get("content-encoding")).toBe("br");
      expect(smallest.headers.get("cache-control")).toBe(forGood);
      expect(smallest.headers.get("vary")).toBe("Accept-Encoding");
      expect(smallest.headers.get("content-type")).toContain("javascript");
      expect(await unzipped(smallest)).toBe(built);

      const zipped = await get("/assets/app-1.js", "gzip, deflate");
      expect(zipped.headers.get("content-encoding")).toBe("gzip");
      expect(zipped.headers.get("cache-control")).toBe(forGood);
      expect(zipped.headers.get("content-type")).toContain("javascript");
      expect(await unzipped(zipped)).toBe(built);
      // One the build left as it is goes gzipped to a browser that takes both.
      const style = await get("/assets/app-1.css", "gzip, br");
      expect(style.headers.get("content-encoding")).toBe("gzip");
      expect(await unzipped(style)).toBe(built);

      // A browser that refuses gzip gets the file as it is, kept for good all the same.
      const plain = await get("/assets/app-1.js", "gzip;q=0, identity");
      expect(plain.headers.get("content-encoding")).toBeNull();
      expect(plain.headers.get("cache-control")).toBe(forGood);
      expect(await plain.text()).toBe(built);

      const page = await get("/", "gzip");
      expect(page.headers.get("cache-control")).toBe("no-store");
      expect(page.headers.get("content-encoding")).toBe("gzip");
      expect(await unzipped(page)).toContain("the page");
    } finally {
      await app.stop();
      await removeTree(root);
    }
  });
  test("a page still on the build before an update gets that build's files, and nothing else of it", async () => {
    const folder = await mkdtemp(join(tmpdir(), "omp-app-ui-"));
    const root = join(folder, "ui");
    const put = async (build: string) => {
      await removeTree(root);
      await mkdir(join(root, "assets"), { recursive: true });
      await writeFile(join(root, `assets/index-${build}.js`), build);
      await writeFile(join(root, "index.html"), build);
    };
    await put("one");
    const app = createAppServer({
      port: 0,
      uiRoot: root,
      uiFilesDir: join(folder, "kept"),
      origins: ["http://allowed.test"],
    });
    const get = (path: string) => fetch(`${app.url}${path}`);
    try {
      const kept = join(folder, "kept/assets/index-one.js");
      for (let tries = 0; tries < 200 && !(await Bun.file(kept).exists()); tries += 1)
        await Bun.sleep(10);
      await put("two");
      expect(await (await get("/")).text()).toBe("two");
      expect(await (await get("/assets/index-two.js")).text()).toBe("two");
      const older = await get("/assets/index-one.js");
      expect([older.status, await older.text()]).toEqual([200, "one"]);
      expect(older.headers.get("cache-control")).toContain("immutable");
      expect((await get("/assets/index-none.js")).status).toBe(404);
      expect((await get("/assets/../../ui/index.html")).status).toBe(404);
    } finally {
      await app.stop();
      await removeTree(folder);
    }
  });
  test("a page put in place while the server runs is served as it is now", async () => {
    const root = await mkdtemp(join(tmpdir(), "omp-app-ui-"));
    const app = createAppServer({ port: 0, uiRoot: root, origins: ["http://allowed.test"] });
    const page = async () => (await fetch(`${app.url}/`)).text();
    try {
      await writeFile(join(root, "index.html"), "<title>one</title>");
      expect(await page()).toBe("<title>one</title>");
      await writeFile(join(root, "index.html"), "<title>another</title>");
      expect(await page()).toBe("<title>another</title>");
    } finally {
      await app.stop();
      await removeTree(root);
    }
  });
  test("accepts a tokenized loopback WebSocket and sends the C0 welcome", async () => {
    const app = createAppServer({
      port: 0,
      token: "right",
      origins: ["http://allowed.test"],
    });
    let socket: WebSocket | undefined;
    try {
      socket = await new Promise<WebSocket>((resolve, reject) => {
        const candidate = new WebSocket(`${app.url}/ws?token=${app.token}`, {
          headers: { origin: "http://allowed.test" },
        });
        candidate.onopen = () => resolve(candidate);
        candidate.onerror = () => reject(new Error("WebSocket upgrade failed"));
      });
      const welcome = await new Promise<unknown>((resolve, reject) => {
        socket?.addEventListener(
          "message",
          (event) => {
            try {
              resolve(JSON.parse(String(event.data)));
            } catch {
              reject(new Error("Welcome frame was not JSON"));
            }
          },
          { once: true },
        );
        socket?.send(
          JSON.stringify({
            type: "hello",
            protocols: ["omp-app/1"],
            client: { name: "test-client", version: "1.0.0" },
          }),
        );
      });
      expect(welcome).toMatchObject({ type: "welcome", protocol: "omp-app/1" });
    } finally {
      if (socket !== undefined) socket.close();
      await app.stop();
    }
  });
  test("a link that carried nothing for a beat's time gets a beat, on a stream no client subscribes to", async () => {
    const app = createAppServer({ port: 0, token: "right", origins: ["http://allowed.test"] });
    let socket: WebSocket | undefined;
    try {
      const frames: { readonly at: number; readonly frame: unknown }[] = [];
      socket = await new Promise<WebSocket>((resolve, reject) => {
        const candidate = new WebSocket(`${app.url}/ws?token=${app.token}`, {
          headers: { origin: "http://allowed.test" },
        });
        candidate.onopen = () => resolve(candidate);
        candidate.onerror = () => reject(new Error("WebSocket upgrade failed"));
      });
      socket.onmessage = (event) =>
        frames.push({ at: Date.now(), frame: JSON.parse(String(event.data)) });
      socket.send(
        JSON.stringify({
          type: "hello",
          protocols: ["omp-app/1"],
          client: { name: "test-client", version: "1.0.0" },
        }),
      );
      await Bun.sleep(LINK_BEAT_EVERY_MS + LINK_BEAT_LOOK_MS + 500);
      const [welcome, beat, ...more] = frames;
      expect(welcome?.frame).toMatchObject({ type: "welcome" });
      expect(beat?.frame).toEqual({
        type: "event",
        stream: LINK_BEAT_STREAM,
        seq: 1,
        payload: null,
      });
      expect(ServerFrame.safeParse(beat?.frame).success).toBe(true);
      // Not before the link was quiet for a beat's time.
      expect((beat?.at ?? 0) - (welcome?.at ?? 0)).toBeGreaterThanOrEqual(LINK_BEAT_EVERY_MS - 50);
      expect(more).toEqual([]);
    } finally {
      if (socket !== undefined) socket.close();
      await app.stop();
    }
  }, 15_000);
  test("a link whose app rests behind others is left alone for longer than a beat's time, and gets its beats again once it is back", () => {
    const beat = new LinkBeat();
    const at = 1_000_000;
    expect(beat.due(at + LINK_BEAT_EVERY_MS, at, REST_BEAT_EVERY_MS)).toBeNull();
    expect(beat.due(at + REST_BEAT_EVERY_MS, at, REST_BEAT_EVERY_MS)).not.toBeNull();
    expect(beat.due(at + LINK_BEAT_EVERY_MS, at)).not.toBeNull();
    // Within what a client takes for a dead link while it looks (`LINK_SILENCE_LIMIT_SECONDS`).
    expect(REST_BEAT_EVERY_MS).toBeLessThan(LINK_SILENCE_LIMIT_SECONDS * 1_000);
  });

  test("a large frame is announced first by a beat that says its size", async () => {
    // A welcome past the size the server announces.
    const serverVersion = `0.0.0-${"long".repeat(17_000)}`;
    const app = createAppServer({
      port: 0,
      token: "right",
      origins: ["http://allowed.test"],
      serverVersion,
    });
    let socket: WebSocket | undefined;
    try {
      const texts: string[] = [];
      socket = await new Promise<WebSocket>((resolve, reject) => {
        const candidate = new WebSocket(`${app.url}/ws?token=${app.token}`, {
          headers: { origin: "http://allowed.test" },
        });
        candidate.onopen = () => resolve(candidate);
        candidate.onerror = () => reject(new Error("WebSocket upgrade failed"));
      });
      socket.onmessage = (event) => texts.push(String(event.data));
      socket.send(
        JSON.stringify({
          type: "hello",
          protocols: ["omp-app/1"],
          client: { name: "test-client", version: "1.0.0" },
        }),
      );
      for (let waited = 0; texts.length < 2 && waited < 5_000; waited += 50) await Bun.sleep(50);
      const [announced, welcome] = texts;
      expect(JSON.parse(announced ?? "null")).toEqual({
        type: "event",
        stream: LINK_BEAT_STREAM,
        seq: 1,
        payload: { coming: welcome?.length },
      });
      expect(welcome?.length).toBeGreaterThanOrEqual(LINK_COMING_MIN_BYTES);
      expect(JSON.parse(welcome ?? "null")).toMatchObject({ type: "welcome", serverVersion });
    } finally {
      if (socket !== undefined) socket.close();
      await app.stop();
    }
  });
  test("deflates larger frames itself, as binary messages, for a client whose WebSocket has no compression and asks", async () => {
    // A welcome past the size the app deflates from.
    const serverVersion = `0.0.0-${"long".repeat(200)}`;
    const app = createAppServer({
      port: 0,
      token: "right",
      origins: ["http://allowed.test"],
      serverVersion,
    });
    const welcome = (query: string) =>
      new Promise<unknown>((resolve, reject) => {
        const socket = new WebSocket(`${app.url}/ws?token=right${query}`, {
          headers: { origin: "http://allowed.test" },
        });
        socket.binaryType = "arraybuffer";
        socket.onopen = () =>
          socket.send(
            JSON.stringify({
              type: "hello",
              protocols: ["omp-app/1"],
              client: { name: "test-client", version: "1.0.0" },
            }),
          );
        socket.onmessage = (event) => {
          socket.close();
          resolve(event.data);
        };
        socket.onerror = () => reject(new Error("WebSocket upgrade failed"));
      });
    try {
      const asked = await welcome("&frames=deflate");
      if (!(asked instanceof ArrayBuffer)) throw new Error("the welcome was not binary");
      expect(JSON.parse(inflateRawSync(new Uint8Array(asked)).toString("utf8"))).toMatchObject({
        type: "welcome",
        serverVersion,
      });
      expect(asked.byteLength).toBeLessThan(serverVersion.length / 4);
      const plain = await welcome("");
      expect(typeof plain).toBe("string");
      expect(JSON.parse(String(plain))).toMatchObject({ type: "welcome", serverVersion });
    } finally {
      await app.stop();
    }
  });
  test("sends no half of an emoji: a reader that is not JavaScript refuses the whole frame it stands in", async () => {
    const serverVersion = `1.0 ${"🕵️".slice(0, 1)}… 🕵️`;
    const app = createAppServer({
      port: 0,
      token: "right",
      origins: ["http://allowed.test"],
      serverVersion,
    });
    try {
      const welcome = await new Promise<string>((resolve, reject) => {
        const socket = new WebSocket(`${app.url.replace("http", "ws")}/ws?token=right`, {
          headers: { origin: "http://allowed.test" },
        });
        socket.onopen = () =>
          socket.send(
            JSON.stringify({
              type: "hello",
              protocols: ["omp-app/1"],
              client: { name: "test-client", version: "1.0.0" },
            }),
          );
        socket.onmessage = (event) => {
          socket.close();
          resolve(String(event.data));
        };
        socket.onerror = () => reject(new Error("WebSocket upgrade failed"));
      });
      expect(welcome).not.toContain("\\ud83d");
      expect(JSON.parse(welcome)).toMatchObject({ type: "welcome", serverVersion: "1.0 … 🕵️" });
    } finally {
      await app.stop();
    }
  });
  test("packs each frame against the ones before it for a client that keeps them: nearly the same again takes a tenth", async () => {
    const serverVersion = `0.0.0-${"long".repeat(200)}`;
    const app = createAppServer({
      port: 0,
      token: "right",
      origins: ["http://allowed.test"],
      serverVersion,
    });
    const sizes: number[] = [];
    let url = "";
    const client = createAppClient({
      url: `${app.url.replace("http", "ws")}/ws`,
      token: "right",
      webSocketFactory: (address) => {
        url = address;
        const socket = new WebSocket(address, { headers: { origin: "http://allowed.test" } });
        socket.addEventListener("message", (event) => {
          sizes.push((event as MessageEvent<ArrayBuffer>).data.byteLength);
        });
        return socket as unknown as WebSocketLike;
      },
      unpackFrames: {
        inflate: (deflated, dictionary) =>
          inflateRawSync(deflated, dictionary === undefined ? {} : { dictionary }),
        text: (bytes) => new TextDecoder().decode(bytes),
      },
    });
    try {
      for (let at = 0; at < 40; at += 1)
        await expect(client.port(AppPort).health({})).rejects.toMatchObject({
          appError: { code: "not_found" },
        });
      expect(client.connectionState).toBe("open");
      expect(url).toContain("frames=deflate&context=1");
      // The welcome, then the same answer over and over.
      const answers = sizes.slice(-10);
      expect(Math.max(...answers)).toBeLessThan(60);
      expect(sizes.length).toBeGreaterThanOrEqual(41);
    } finally {
      client.dispose();
      await app.stop();
    }
  });
  test("compresses the link for a client that asks for it, as browsers do (slow links: a plane's Wi-Fi)", async () => {
    const app = createAppServer({ port: 0, token: "right", origins: ["http://allowed.test"] });
    try {
      const { hostname, port } = new URL(app.url);
      // The upgrade's answer, then the first byte of the frame that answers the client's hello (the welcome).
      const { head, welcomeFirstByte } = await new Promise<{
        head: string;
        welcomeFirstByte: number;
      }>((resolve, reject) => {
        let got = Buffer.alloc(0);
        let head: string | undefined;
        const socket = connect({ host: hostname, port: Number(port) }, () => {
          socket.write(
            [
              "GET /ws?token=right HTTP/1.1",
              `Host: ${hostname}:${port}`,
              "Origin: http://allowed.test",
              "Upgrade: websocket",
              "Connection: Upgrade",
              "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
              "Sec-WebSocket-Version: 13",
              "Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits",
              "",
              "",
            ].join("\r\n"),
          );
        });
        socket.on("data", (chunk: Buffer) => {
          got = Buffer.concat([got, chunk]);
          if (head === undefined) {
            const end = got.indexOf("\r\n\r\n");
            if (end === -1) return;
            head = got.subarray(0, end).toString("latin1");
            got = got.subarray(end + 4);
            // A client's frames are masked; this one is the hello, uncompressed (RSV1 clear).
            const hello = Buffer.from(
              JSON.stringify({
                type: "hello",
                protocols: ["omp-app/1"],
                client: { name: "test-client", version: "1.0.0" },
              }),
            );
            const mask = Buffer.from([7, 1, 9, 3]);
            socket.write(
              Buffer.concat([
                Buffer.from([0x81, 0x80 | hello.length]),
                mask,
                Buffer.from(hello.map((byte, index) => byte ^ (mask[index % 4] ?? 0))),
              ]),
            );
          }
          // The link's first ping (opcode 9, under 126 bytes) goes ahead of the welcome.
          while (got.length > 1 && ((got[0] ?? 0) & 0x0f) === 9)
            got = got.subarray(2 + (got[1] ?? 0));
          if (got.length < 2) return;
          socket.destroy();
          resolve({ head, welcomeFirstByte: got[0] ?? 0 });
        });
        socket.on("error", reject);
      });
      expect(head).toStartWith("HTTP/1.1 101");
      expect(head.toLowerCase()).toContain("sec-websocket-extensions: permessage-deflate");
      // What one update took from the ones before it is what makes a chat's small updates small.
      expect(head.toLowerCase()).not.toContain("server_no_context_takeover");
      // RSV1 set: the welcome went out deflated, not only offered.
      expect(welcomeFirstByte & 0x40).toBe(0x40);
    } finally {
      await app.stop();
    }
  });
  test("closes unauthorized upgraded sockets with typed auth codes and no welcome", async () => {
    const app = createAppServer({
      port: 0,
      token: "right",
      origins: ["http://allowed.test"],
    });
    try {
      const close = async (
        url: string,
        origin: string,
      ): Promise<{ code: number; reason: string }> => {
        const socket = new WebSocket(url, { headers: { origin } });
        return new Promise((resolve, reject) => {
          socket.onerror = () => undefined;
          socket.onclose = (event) => {
            resolve({ code: event.code, reason: event.reason });
            socket.close();
          };
          setTimeout(() => reject(new Error("unauthorized socket did not close")), 1_000);
        });
      };
      await expect(close(`${app.url}/ws?token=wrong`, "http://allowed.test")).resolves.toEqual({
        code: 4401,
        reason: "invalid token",
      });
      await expect(close(`${app.url}/ws?token=right`, "http://denied.test")).resolves.toEqual({
        code: 4403,
        reason: "origin not allowed",
      });
    } finally {
      void app.stop();
    }
  });

  test("with a remote origin, a WebSocket at that address reaches the checks, and the launch token does not count there", async () => {
    const remote = { origin: "https://omp.example.com", host: "omp.example.com" };
    const app = createAppServer({
      port: 0,
      token: "right",
      remote,
    });
    /**
     * Opens a socket with the Host and Origin a browser sends through a proxy that passes them on, and says how it
     * ended: the welcome, refused before the upgrade (the socket never opened), or closed after it with a code.
     */
    const attempt = (host: string, origin: string) =>
      new Promise<"welcome" | "refused" | `closed ${number}`>((resolve) => {
        let opened = false;
        const socket = new WebSocket(`${app.url}/ws?token=right`, { headers: { host, origin } });
        socket.onopen = () => {
          opened = true;
          socket.send(
            JSON.stringify({
              type: "hello",
              protocols: ["omp-app/1"],
              client: { name: "test-client", version: "1.0.0" },
            }),
          );
        };
        socket.onmessage = () => {
          resolve("welcome");
          socket.close();
        };
        socket.onclose = (event) => resolve(opened ? `closed ${event.code}` : "refused");
        socket.onerror = () => undefined;
      });
    try {
      // The address's Host and Origin pass; the launch token counts on this computer only, so the socket is told to pair.
      expect(await attempt(remote.host, remote.origin)).toBe("closed 4401");
      // Another name is refused before the upgrade, so the custom Host really reached the server.
      expect(await attempt("other.example.com", remote.origin)).toBe("refused");
      expect(await attempt(remote.host, "https://evil.example")).toBe("closed 4403");
      // On this computer, the token still opens it.
      const here = `127.0.0.1:${app.port}`;
      expect(await attempt(here, `http://${here}`)).toBe("welcome");
    } finally {
      await app.stop();
    }
  });
});
