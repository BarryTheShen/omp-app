import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FolderPath, RequestId } from "@omp-app/contracts";
import { type Alert, AlertWatch } from "../../alerts";
import type { Logger } from "../../logging";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { Moments } from "../../moments";
import { NetLog } from "../../netlog";
import { OmpProcessRegistry } from "../../process";
import type { PortHandlerContext } from "../../registry/ports";
import { EventReplayHub } from "../../replay";
import { RestingLinks } from "../../resting-links";
import { ompStandIn } from "../../test-fixtures/harnesses";
import { createAppPortRegistration } from "./app";
import type { A0PortContext } from "./context";

type HandlerSet = Readonly<Record<string, (args: unknown, context: PortHandlerContext) => unknown>>;

/** AppPort over a context with no chats: AppPort starts none. */
function appHandlers(overrides: Partial<A0PortContext> = {}): HandlerSet {
  const context: A0PortContext = {
    processRegistry: new OmpProcessRegistry({
      createProcess: () => {
        throw new Error("AppPort starts no chat");
      },
    }),
    replay: new EventReplayHub(),
    capabilities: {},
    resolveThread: async () => undefined,
    newestCopy: async () => undefined,
    harnesses: ompStandIn(),
    latestThread: async () => undefined,
    serverInfo: {
      instanceId: "instance-a0-7",
      serverVersion: "test",
      launchFolder: FolderPath.parse("/workspace"),
      omp: null,
    },
    health: { status: "ok" },
    ...overrides,
  };
  return createAppPortRegistration(context).handlers as HandlerSet;
}

function handler(handlers: HandlerSet, name: string) {
  const found = handlers[name];
  if (found === undefined) throw new Error(`missing handler ${name}`);
  return found;
}

function call(): PortHandlerContext {
  return {
    signal: new AbortController().signal,
    connectionId: "app",
    requestId: RequestId.parse("call-app"),
    portContext: undefined,
  };
}

/** A logger that keeps what it is told. */
function keepingLogger(): {
  readonly logger: Logger;
  readonly events: Array<{ level: string; event: string; fields: Record<string, unknown> }>;
} {
  const events: Array<{ level: string; event: string; fields: Record<string, unknown> }> = [];
  return {
    events,
    logger: {
      path: "/log/omp-app.log",
      info: (event, fields) => events.push({ level: "info", event, fields: { ...fields } }),
      warn: (event, fields) => events.push({ level: "warn", event, fields: { ...fields } }),
      error: (event, fields) => events.push({ level: "error", event, fields: { ...fields } }),
      addSecret: () => undefined,
      flush: () => Promise.resolve(),
    },
  };
}

describe("AppPort", () => {
  test("an app that goes on behind others says so for its own link, and that it is back", () => {
    const resting = new RestingLinks();
    const app = appHandlers({ resting });
    const own = call();
    handler(app, "restLink")({ resting: true }, own);
    expect([resting.has(own.connectionId), resting.has("another")]).toEqual([true, false]);
    handler(app, "restLink")({ resting: false }, own);
    expect(resting.has(own.connectionId)).toBe(false);
  });

  test("returns server information, capabilities and health", () => {
    const app = appHandlers();
    expect(handler(app, "serverInfo")({}, call())).toMatchObject({ instanceId: "instance-a0-7" });
    expect(handler(app, "capabilities")({}, call())).toEqual({});
    expect(handler(app, "health")({}, call())).toEqual({ status: "ok" });
  });

  test("browser errors reach the debug log cut to size, and a page stuck in a loop cannot flood it", () => {
    const { logger, events } = keepingLogger();
    const report = handler(appHandlers({ logger }), "reportClientError");
    expect(
      report(
        {
          kind: "unhandledrejection",
          message: "x".repeat(1_500),
          stack: "s".repeat(4_000),
          page: "http://127.0.0.1:4317/",
        },
        call(),
      ),
    ).toBeNull();
    expect(events).toHaveLength(1);
    expect(events[0]?.event).toBe("client.error");
    expect(String(events[0]?.fields.message).length).toBeLessThan(530);
    expect(String(events[0]?.fields.stack).length).toBeLessThan(2_030);
    expect(events[0]?.fields.kind).toBe("unhandledrejection");

    for (let index = 0; index < 100; index += 1) {
      report({ kind: "console", message: `loop ${index}` }, call());
    }
    // 30 a minute at most (the first report counts): the rest are dropped.
    expect(events.filter((event) => event.event === "client.error")).toHaveLength(30);
  });

  test("an app's own log is kept as a file beside the server's log, the newest 20 only; without a log it is said", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omp-app-client-logs-"));
    try {
      const { logger, events } = keepingLogger();
      const app = appHandlers({
        logger,
        serverInfo: {
          instanceId: "instance-a0-7",
          serverVersion: "test",
          launchFolder: FolderPath.parse("/workspace"),
          omp: null,
          logFile: join(dir, "omp-app.log"),
        },
      });
      const send = handler(app, "reportClientLog");
      const saved = (await send(
        { client: "omp-desktop", version: "0.0.64", text: "qrc:/Icon.qml: oops\n" },
        call(),
      )) as {
        fileName: string;
      };
      expect(saved.fileName).toMatch(/^omp-desktop-\d{4}-\d{2}-\d{2}T[\d-]+Z\.log$/);
      const text = await readFile(join(dir, "client-logs", saved.fileName), "utf8");
      expect(text).toMatch(/^omp-desktop 0\.0\.64, handed in \d{4}-/);
      expect(text.endsWith("qrc:/Icon.qml: oops\n")).toBe(true);
      expect(events.find((event) => event.event === "client.log")?.fields).toMatchObject({
        client: "omp-desktop",
        file: saved.fileName,
      });

      for (let index = 0; index < 24; index += 1) {
        await send({ client: "omp-desktop", version: "0.0.64", text: `log ${index}` }, call());
        await Bun.sleep(2);
      }
      const kept = (await readdir(join(dir, "client-logs"))).sort();
      expect(kept).toHaveLength(20);
      // The oldest went: the first one sent is no longer there, the last one is.
      expect(kept).not.toContain(saved.fileName);
      expect(await readFile(join(dir, "client-logs", kept.at(-1) ?? ""), "utf8")).toEndWith(
        "log 23",
      );

      const unkept = Promise.resolve(
        handler(appHandlers(), "reportClientLog")(
          { client: "omp-desktop", version: "1", text: "" },
          call(),
        ),
      );
      expect(
        await unkept.then(
          () => "kept",
          (failure: { appError?: { code?: string } }) => failure.appError?.code,
        ),
      ).toBe("unavailable");
    } finally {
      await removeTree(dir);
    }
  });

  test("browser performance traces reach the log with names and numbers only", () => {
    const { logger, events } = keepingLogger();
    expect(
      handler(appHandlers({ logger }), "reportClientTrace")(
        { marks: { click: 1, newest_20_painted: 44 }, gaps: [52], supported: ["layout-shift"] },
        call(),
      ),
    ).toBeNull();
    expect(events).toEqual([
      {
        level: "info",
        event: "trace",
        fields: {
          mark_click: 1,
          mark_newest_20_painted: 44,
          gaps: [52],
          supported: ["layout-shift"],
        },
      },
    ]);
  });

  test("an app that keeps a recording tells its moments with whose they were, and its slow calls raise no alarm of their own", async () => {
    const { logger, events } = keepingLogger();
    const written: string[] = [];
    const moments = new Moments({
      dir: "/m",
      write: async (_file, text) => void written.push(text),
    });
    // Its clock stands still: the answer below took the server no time, however busy this computer is.
    const netLog = new NetLog({ dir: "/n", write: async () => undefined, now: () => 1_000 });
    const alerts: Alert[] = [];
    const watch = new AlertWatch({ logged: (alert) => alerts.push(alert) });
    const handlers = appHandlers({ logger, moments, netLog, alerts: watch });
    const link = netLog.opened("app", {
      client: "phone",
      device: "215a",
      deflate: true,
      wsDeflate: false,
    });
    link.received(
      JSON.stringify({ type: "call", id: "9", port: "A0.stats", method: "chat", args: {} }),
    );
    link.sent({ type: "result", id: "9", ok: true, value: {} }, 2_000, 500);
    const slow = [{ kind: "A0.stats.chat", n: 1, totalMs: 9_000, maxMs: 9_000 }];

    // Before it told of any use, it is an older app: its slow call is an alert, and its events are.
    handler(handlers, "reportTimes")({ device: "iphone", calls: slow, sends: [] }, call());
    handler(handlers, "reportEvents")(
      { device: "iphone", events: [{ type: "wait", name: "usage: this chat", ms: 3_000 }] },
      call(),
    );
    expect(alerts.map((alert) => alert.type)).toEqual(["slow_one", "wait_slow"]);

    handler(handlers, "reportEvents")(
      {
        device: "iphone",
        app: "7d32953",
        useMs: 60_000,
        traces: [{ marks: { live_ms: 20_000 }, gaps: [], supported: ["chat-open", "native"] }],
        events: [
          {
            type: "wait",
            name: "usage: this chat",
            ms: 3_000,
            steps: [
              { at: 0, what: "answer A0.stats.chat", took: 2_950, call: "9" },
              { at: 700, what: "ping", took: 240 },
            ],
          },
        ],
      },
      call(),
    );
    handler(handlers, "reportTimes")({ device: "iphone", calls: slow, sends: [] }, call());
    expect(alerts).toHaveLength(2);
    await moments.written();
    const moment = JSON.parse(written.join("").trim().split("\n")[1] ?? "{}");
    expect(moment).toMatchObject({ ev: "moment", id: "215a", blame: "design" });
    expect(moment.parts.server).toBeUndefined();
    // Its traces came with it: each a line of the log, as when sent alone, and a slow open no alarm of its own.
    expect(events.map((event) => event.event)).toEqual(["trace"]);
  });

  test("a report that comes again, its first answer lost with the link, counts once", async () => {
    const written: string[] = [];
    const moments = new Moments({
      dir: "/m",
      write: async (_file, text) => void written.push(text),
    });
    const handlers = appHandlers({ moments });
    const wait = (at: number) => ({ type: "wait", name: "chat: newest", ms: 9_000, at }) as const;
    const tell = (events: readonly ReturnType<typeof wait>[]) =>
      handler(handlers, "reportEvents")(
        { device: "iphone", app: "7d32953", useMs: 0, events },
        call(),
      );
    await tell([wait(1), wait(2)]);
    await tell([wait(1), wait(2), wait(3)]);
    await moments.written();
    const told = written.join("").trim().split("\n");
    expect(told.map((line) => JSON.parse(line).t)).toEqual(
      [1, 2, 3].map((at) => new Date(at).toISOString()),
    );
  });

  test("the desktop app's log raises alarms only while it does not tell its moments itself", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omp-app-desktop-log-"));
    try {
      const alerts: Alert[] = [];
      const handlers = appHandlers({
        serverInfo: {
          instanceId: "instance-a0-7",
          serverVersion: "test",
          launchFolder: FolderPath.parse("/workspace"),
          omp: null,
          logFile: join(dir, "omp-app.log"),
        },
        moments: new Moments({ dir: "/m", write: async () => undefined }),
        alerts: new AlertWatch({ logged: (alert) => alerts.push(alert) }),
      });
      const text = [
        '2026-12-20T09:02:22.464 info [omp.probe] stall {"atMs":340942,"doing":{},"ms":1967}',
        '2026-12-20T09:10:00.001 info [omp.probe] link {"cause":"no-answer","outage_ms":4820}',
        "",
      ].join("\n");
      const send = () =>
        handler(handlers, "reportClientLog")(
          { client: "omp-desktop", version: "0.2.146", text },
          call(),
        );
      await send();
      expect(alerts.map((alert) => alert.type)).toEqual(["hitch", "link_drop"]);
      handler(handlers, "reportEvents")(
        { device: "omp-desktop", app: "0.2.147", useMs: 0, events: [] },
        call(),
      );
      await send();
      expect(alerts).toHaveLength(2);
    } finally {
      await removeTree(dir);
    }
  });

  test("the debug report comes from the composition's seam, and is unavailable without one", async () => {
    await expect(handler(appHandlers(), "debugReport")({}, call())).rejects.toMatchObject({
      appError: { code: "unavailable" },
    });
    const withSeam = appHandlers({
      debugReport: async () => ({ fileName: "omp-app-debug-x.log", text: "report text" }),
    });
    expect(await handler(withSeam, "debugReport")({}, call())).toEqual({
      fileName: "omp-app-debug-x.log",
      text: "report text",
    });
  });

  test("omp updates: on with no job until a job writes; its last word read back; the switch writes what the job reads", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omp-updates-"));
    try {
      const files = {
        status: join(dir, "omp-update.json"),
        settings: join(dir, "omp-update-settings.json"),
        request: join(dir, "omp-update-request.json"),
      };
      const handlers = appHandlers({ ompUpdates: files });
      const read = () => handler(handlers, "ompUpdates")({}, call());
      expect(await read()).toEqual({
        enabled: true,
        schedule: { everyNights: 3, installHour: 3 },
        request: null,
        job: null,
      });

      // As the night job writes it, with a field of its own that the app passes over.
      const lastNight = { at: "2026-11-16T06:00:00.012Z", result: "No new omp to try." };
      await writeFile(
        files.status,
        JSON.stringify({ version: 1, lastNight, pending: "18.18.9", told: ["x"] }),
      );
      expect(await read()).toMatchObject({ enabled: true, job: { lastNight, pending: "18.18.9" } });
      // While a long run goes on, the job says what it does.
      await writeFile(
        files.status,
        JSON.stringify({ version: 1, lastNight, running: "Testing omp 18.21.0 since 23:10." }),
      );
      expect(((await read()) as { job: unknown }).job).toEqual({
        lastNight,
        running: "Testing omp 18.21.0 since 23:10.",
      });
      await writeFile(
        files.status,
        JSON.stringify({ version: 1, lastNight, blocked: "back on 0.3.1632" }),
      );
      expect(((await read()) as { job: unknown }).job).toEqual({
        lastNight,
        blocked: "back on 0.3.1632",
      });
      // A file of another shape is no job's word: nothing is shown rather than something wrong.
      await writeFile(files.status, JSON.stringify({ version: 2, lastNight }));
      expect(((await read()) as { job: unknown }).job).toBeNull();

      const off = await handler(handlers, "setOmpUpdates")({ enabled: false }, call());
      expect(off).toMatchObject({ enabled: false });
      expect(JSON.parse(await readFile(files.settings, "utf8"))).toEqual({
        version: 1,
        enabled: false,
        everyNights: 3,
        installHour: 3,
      });
      expect(await handler(handlers, "setOmpUpdates")({ enabled: true }, call())).toMatchObject({
        enabled: true,
      });

      // A settings file that cannot be read is off, as the job reads it: the switch never says on while the job is off.
      await writeFile(files.settings, "{ not json");
      expect(await read()).toMatchObject({
        enabled: false,
        schedule: { everyNights: 3, installHour: 3 },
      });
    } finally {
      await removeTree(dir);
    }
  });

  test("omp updates: how often and when, each changed alone and kept with the others; a field out of range reads as usual", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omp-updates-"));
    try {
      const files = {
        status: join(dir, "omp-update.json"),
        settings: join(dir, "omp-update-settings.json"),
        request: join(dir, "omp-update-request.json"),
      };
      const handlers = appHandlers({ ompUpdates: files });
      const set = (change: object) => handler(handlers, "setOmpUpdates")(change, call());
      await set({ enabled: false });
      expect(await set({ everyNights: 1 })).toMatchObject({
        enabled: false,
        schedule: { everyNights: 1, installHour: 3 },
      });
      expect(await set({ installHour: 21 })).toMatchObject({
        enabled: false,
        schedule: { everyNights: 1, installHour: 21 },
      });
      expect(JSON.parse(await readFile(files.settings, "utf8"))).toEqual({
        version: 1,
        enabled: false,
        everyNights: 1,
        installHour: 21,
      });
      // Written by hand out of range: the field reads as usual, as the job reads it; the switch keeps its own.
      await writeFile(
        files.settings,
        JSON.stringify({ version: 1, enabled: true, everyNights: 30, installHour: 2.5 }),
      );
      expect(await handler(handlers, "ompUpdates")({}, call())).toMatchObject({
        enabled: true,
        schedule: { everyNights: 3, installHour: 3 },
      });
    } finally {
      await removeTree(dir);
    }
  });

  test("Update now leaves the job one request; pressing again while it waits changes nothing; taken, a new one can be left", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omp-updates-"));
    try {
      const files = {
        status: join(dir, "omp-update.json"),
        settings: join(dir, "omp-update-settings.json"),
        request: join(dir, "omp-update-request.json"),
      };
      const handlers = appHandlers({ ompUpdates: files });
      const press = () => handler(handlers, "requestOmpUpdate")({}, call());
      const first = (await press()) as { request: { at: string } | null };
      expect(first.request?.at).toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(JSON.parse(await readFile(files.request, "utf8"))).toEqual({
        version: 1,
        at: first.request?.at,
      });
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(((await press()) as { request: unknown }).request).toEqual(first.request);
      // The job takes it (it moves the file away) when it starts on it.
      await rm(files.request);
      expect(
        ((await handler(handlers, "ompUpdates")({}, call())) as { request: unknown }).request,
      ).toBeNull();
      expect(((await press()) as { request: unknown }).request).not.toEqual(first.request);
    } finally {
      await removeTree(dir);
    }
  });

  test("without the files a run reads no job and can neither save nor ask", async () => {
    expect(await handler(appHandlers(), "ompUpdates")({}, call())).toEqual({
      enabled: true,
      schedule: { everyNights: 3, installHour: 3 },
      request: null,
      job: null,
    });
    await expect(
      handler(appHandlers(), "setOmpUpdates")({ enabled: false }, call()),
    ).rejects.toMatchObject({
      appError: { code: "unavailable" },
    });
    await expect(handler(appHandlers(), "requestOmpUpdate")({}, call())).rejects.toMatchObject({
      appError: { code: "unavailable" },
    });
  });
});
