import { describe, expect, test } from "bun:test";
import { SessionSubagentsResult } from "@omp-app/contracts";
import type { A1PortContext } from "./context";
import { createSessionFileStoreRegistration } from "./session-file-store";

const PARENT_PATH = "/home/u/.omp/agent/sessions/-w/parent.jsonl";

function internalSession(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    sessionFile: `/home/u/.omp/agent/sessions/-w/${id}.jsonl`,
    version: 3,
    title: "A chat",
    firstPrompt: null,
    cwd: "/w",
    createdAt: "2026-10-07T02:39:26.959Z",
    updatedAt: "2026-10-07T02:40:00.000Z",
    messageCount: 2,
    assistantTurns: 1,
    sizeBytes: 100,
    status: "complete" as const,
    liveness: { lease: "free" as const, serverProcess: false },
    subagents: [],
    parseWarnings: [],
    entries: [],
    ...overrides,
  };
}

interface Warning {
  readonly event: string;
  readonly fields: Readonly<Record<string, unknown>> | undefined;
}

/** The registration's list handler over a fake store and its pins, and the lines it wrote to the debug log. */
function lister(sessions: readonly unknown[], older: readonly { id: string }[] = [], pins = "[]") {
  const warnings: Warning[] = [];
  const context = {
    sessionFileStore: {
      listSessions: async (args: { also?: ReadonlySet<string> }) => ({
        sessions,
        also: older.filter((chat) => args.also?.has(chat.id)),
        nextCursor: null,
        running: [],
      }),
      onBackground: () => () => undefined,
    },
    sessionPinStore: {
      list: async () => ({
        pins: (JSON.parse(pins) as string[]).map((sessionId) => ({ sessionId, pinned: true })),
      }),
    },
    publish: () => undefined,
    watchStreamActivity: () => () => undefined,
    logger: {
      warn: (event: string, fields?: Record<string, unknown>) => warnings.push({ event, fields }),
    },
  } as unknown as A1PortContext;
  const registration = createSessionFileStoreRegistration(context);
  const call = async (
    args: { withoutSubagents?: boolean; withPinned?: boolean; harnesses?: boolean } = {},
  ) => {
    const handler = registration.handlers.listSessions;
    if (handler === undefined) throw new Error("no listSessions handler");
    return (await handler({ folder: "/w", ...args }, {
      signal: new AbortController().signal,
      connectionId: "c",
      requestId: "r",
      portContext: undefined,
    } as never)) as {
      sessions: {
        id: string;
        parentSession: string | null;
        subagents: unknown[];
        harness?: string;
      }[];
      pinned?: { id: string; subagents: unknown[] }[];
      nextCursor: string | null;
    };
  };
  return { call, warnings };
}

test("the newest subagents come with their start, and with the name and end their chat's host said; a whole list as older apps know it", async () => {
  const worker = (agentId: string, endedAt: string | null, title?: string) => ({
    key: agentId,
    agentId,
    parent: null,
    sessionFile: `/home/u/.omp/agent/sessions/-w/parent/${agentId}.jsonl`,
    header: {
      type: "session",
      id: agentId,
      cwd: "/w",
      timestamp: "2026-10-07T02:00:00.000Z",
      ...(title === undefined ? {} : { title }),
    },
    leafId: null,
    entryCount: 1,
    aborted: false,
    status: endedAt === null ? "unknown" : "completed",
    endedAt,
    agent: "task",
  });
  const at = Date.parse("2026-10-07T02:10:00.000Z");
  const transcripts = [
    worker("Known", "2026-10-07T02:30:00.000Z", "Its title"),
    // Its host was started again since, and knows nothing of it.
    worker("Other", "2026-10-07T02:20:00.000Z", "Look at the roof"),
    // Their transcripts do not say yet that they ended: one its host has told of, one was cut off with its omp.
    worker("Just", null),
    worker("Cut", null),
    worker("Works", null),
  ];
  const ends = [
    { id: "Known", at, name: "Reading the files" },
    { id: "Just", at, status: "completed" },
    { id: "Cut", at },
  ];
  const { handlers } = createSessionFileStoreRegistration({
    sessionFileStore: {
      onBackground: () => () => undefined,
      listSubagents: async ({ newest }: { newest?: number }) => ({
        sessionFile: PARENT_PATH,
        transcripts,
        ...(newest === undefined ? {} : { total: 40 }),
      }),
    },
    helperEnds: (file: string) =>
      new Map(file === PARENT_PATH ? ends.map((end) => [end.id, end]) : []),
    publish: () => undefined,
    watchStreamActivity: () => () => undefined,
  } as unknown as A1PortContext);
  const list = async (args: object) =>
    SessionSubagentsResult.parse(
      await handlers.listSubagents?.({ sessionFile: PARENT_PATH, ...args }, {
        signal: new AbortController().signal,
      } as never),
    );
  const newest = await list({ newest: 5 });
  const startedAt = "2026-10-07T02:00:00.000Z";
  expect(newest.total).toBe(40);
  expect(newest.transcripts).toMatchObject([
    { startedAt, endedAt: "2026-10-07T02:10:00.000Z", description: "Reading the files" },
    { startedAt, endedAt: "2026-10-07T02:20:00.000Z", description: "Look at the roof" },
    { recordedStatus: "completed", endedAt: "2026-10-07T02:10:00.000Z" },
    { recordedStatus: "aborted", endedAt: "2026-10-07T02:10:00.000Z" },
    { status: "unknown", endedAt: null },
  ]);
  const whole = await list({});
  expect(Object.keys(whole)).toEqual(["sessionFile", "transcripts"]);
  expect(Object.keys(whole.transcripts[0] ?? {})).not.toContain("startedAt");
  expect(Object.keys(whole.transcripts[0] ?? {})).not.toContain("description");
});

describe("listing sessions", () => {
  test("a fork whose parent is a session id is listed, with no parent (omp writes an id, not a path)", async () => {
    const { call, warnings } = lister([
      internalSession("fork", { parentSession: "01a11405-b2e2-7321-bcc1-4c256aa64d3d" }),
    ]);
    const result = await call();
    expect(result.sessions.map((session) => [session.id, session.parentSession])).toEqual([
      ["fork", null],
    ]);
    expect(warnings).toEqual([]);
  });

  test("a parent that is a path is kept as it is", async () => {
    const { call } = lister([internalSession("child", { parentSession: PARENT_PATH })]);
    expect((await call()).sessions[0]?.parentSession).toBe(PARENT_PATH);
  });

  test("subagents are listed, and left out for a page that asks for the list without them", async () => {
    const worker = {
      key: "Reader",
      agentId: "Reader",
      parent: null,
      sessionFile: "/home/u/.omp/agent/sessions/-w/parent/Reader.jsonl",
      leafId: null,
      entryCount: 2,
      aborted: false,
      status: "unknown",
      endedAt: null,
      agent: null,
    };
    const { call } = lister([internalSession("parent", { subagents: [worker] })]);
    expect((await call()).sessions[0]?.subagents).toHaveLength(1);
    expect((await call({ withoutSubagents: true })).sessions[0]?.subagents).toEqual([]);
  });

  test("the pinned chats older than the page come with it when they are asked for, also without their subagents", async () => {
    const older = [
      internalSession("pinned", { subagents: [{ key: "Reader" }] }),
      internalSession("other"),
    ];
    const { call } = lister([internalSession("new")], older, '["pinned"]');
    const asked = await call({ withPinned: true, withoutSubagents: true });
    expect(asked.sessions.map((session) => session.id)).toEqual(["new"]);
    expect(asked.pinned?.map((session) => [session.id, session.subagents])).toEqual([
      ["pinned", []],
    ]);
    // An app from before it does not know the field.
    expect(await call()).not.toHaveProperty("pinned");
    // Pins that cannot be read do not take the list with them.
    const damaged = await lister([internalSession("new")], older, "{").call({ withPinned: true });
    expect(damaged.sessions.map((session) => session.id)).toEqual(["new"]);
    expect(damaged.pinned).toEqual([]);
  });

  test("a chat says whose it is to an app that asks; one from before would refuse the field", async () => {
    const chats = [internalSession("omps"), internalSession("echos", { harness: "echo" })];
    const named = (listed: { sessions: { harness?: string }[] }) =>
      listed.sessions.map(({ harness }) => harness);
    const { call } = lister(chats);
    expect(named(await call({ harnesses: true }))).toEqual([undefined, "echo"]);
    expect(named(await call())).toEqual([undefined, undefined]);

    // A chat's own row, read by its file, the same.
    const { handlers } = createSessionFileStoreRegistration({
      sessionFileStore: {
        onBackground: () => () => undefined,
        readSession: async () => chats[1],
        readSessionRow: async () => chats[1],
      },
      publish: () => undefined,
      watchStreamActivity: () => () => undefined,
    } as unknown as A1PortContext);
    for (const read of ["readSession", "readSessionRow"])
      for (const harnesses of [true, undefined]) {
        const row = await handlers[read]?.({ sessionFile: PARENT_PATH, harnesses }, {
          signal: new AbortController().signal,
        } as never);
        expect((row as { harness?: string }).harness).toBe(harnesses ? "echo" : undefined);
      }
  });

  test("a chat without a parent is listed without one", async () => {
    const { call } = lister([internalSession("plain")]);
    expect((await call()).sessions[0]?.parentSession).toBeNull();
  });

  test("a chat that does not fit the contract is skipped and logged; the rest are listed, never the page refused", async () => {
    const { call, warnings } = lister([
      internalSession("before"),
      internalSession("broken", { cwd: "not-an-absolute-folder" }),
      internalSession("after"),
    ]);
    const result = await call();
    expect(result.sessions.map((session) => session.id)).toEqual(["before", "after"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.event).toBe("sessions.skipped");
    expect(warnings[0]?.fields?.count).toBe(1);
    expect(String(warnings[0]?.fields?.first_problem)).toContain("cwd");
  });
});

test("a chat is found by its name: the best fits first, as many as asked for", async () => {
  const names = ["Fix the parser", "Résumé", "Secret research", "Understand resumes"];
  const id = (n: number) => `01a2a1c6-9d81-74e2-a0b2-28000000000${n}`;
  const at = (n: number) => ({
    folder: `/work/${n}`,
    sessionFile: `/work/${n}/chat.jsonl`,
    updatedAt: "2026-12-24T18:00:00.000Z",
  });
  const registration = createSessionFileStoreRegistration({
    sessionFileStore: {
      names: async () => names.map((name, n) => ({ id: id(n), name, ...at(n) })),
      onBackground: () => () => undefined,
    },
    publish: () => undefined,
    watchStreamActivity: () => () => undefined,
  } as unknown as A1PortContext);
  const named = (typed: string, limit = 10) =>
    registration.handlers.named?.({ typed, limit }, {
      signal: new AbortController().signal,
      connectionId: "c",
      requestId: "r",
      portContext: undefined,
    } as never);
  expect(await named("res")).toEqual({
    chats: [1, 2, 3].map((n) => ({ id: id(n), name: names[n], at: at(n) })),
  });
  expect(await named("res", 1)).toEqual({
    chats: [{ id: id(1), name: "Résumé", at: at(1) }],
  });
  expect(await named("res parser")).toEqual({ chats: [] });
});
