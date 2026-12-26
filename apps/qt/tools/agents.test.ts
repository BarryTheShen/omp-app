// The desktop app says and does with agents what the web does (`apps/ui/src/standing/{words,forms}.ts`): its own copies in
// `qml/agents.mjs`, held to the web's functions over the same agents, jobs and typed words.
import { describe, expect, test } from "bun:test";
import * as contracts from "../../../packages/contracts/src/index";
import * as webForms from "../../ui/src/standing/forms";
import * as webWords from "../../ui/src/standing/words";
import * as qt from "../qml/agents.mjs";

const NOW = new Date(2026, 11, 26, 14, 30).getTime();
const MINUTE = 60_000;
const DAY = 86_400_000;

type Job = contracts.AgentJob;
let made = 0;
const job = (fields: Record<string, unknown>): Job =>
  ({
    id: `job-${made++}`,
    title: "Look at issue 12",
    why: { kind: "person", from: null },
    state: "done",
    thread: null,
    chat: null,
    createdAt: NOW - DAY,
    startedAt: NOW - 90 * MINUTE,
    endedAt: null,
    problem: null,
    spent: 0,
    ...fields,
  }) as unknown as Job;

const JOBS: readonly Job[] = [
  ...["waiting", "working", "asks", "done", "stopped", "failed"].flatMap((state) => [
    job({ state, chat: "c1" }),
    job({ state, endedAt: NOW - 3 * DAY, problem: "No answer came.", title: "Board" }),
    job({ state, startedAt: null, endedAt: NOW - 20 * MINUTE }),
  ]),
  ...["person", "time", "issue", "program", "chat"].flatMap((kind) => [
    job({ why: { kind, from: null } }),
    job({ why: { kind, from: "owner/repo#12" } }),
  ]),
];
const of = (...states: string[]): Job[] =>
  states.map((state, at) => job({ state, chat: `chat-${at}`, title: `Job ${at}` }));
const rowOf = (fields: Record<string, unknown>): contracts.AgentRow =>
  ({
    id: "keeper",
    name: "Board keeper",
    about: "",
    on: true,
    next: null,
    jobs: [],
    week: 0,
    folder: "/agents/keeper",
    ...fields,
  }) as unknown as contracts.AgentRow;
const ROWS = [
  rowOf({}),
  rowOf({ on: false }),
  ...[NOW + 5 * MINUTE, NOW + DAY, NOW + 5 * DAY, NOW + 40 * DAY, null].map((at) =>
    rowOf({ next: { kind: "time", at } }),
  ),
  ...["issue", "program", "chat"].map((kind) => rowOf({ next: { kind, at: null } })),
  ...[0.004, 0.005, 0.4, 9.99, 9.999, 1_234.4, 1_234_567].map((week) => rowOf({ week })),
  rowOf({ jobs: of("working") }),
  rowOf({ jobs: of("asks", "waiting") }),
  rowOf({ jobs: of("asks", "asks", "working", "working", "waiting", "waiting"), on: false }),
  rowOf({ jobs: [job({ state: "waiting" }), ...of("working", "working", "working", "working")] }),
];

const WAKES = [
  { id: "w1", on: true, text: "", kind: "time", days: [1, 2, 3, 4, 5], at: "09:00", zone: "UTC" },
  {
    id: "w2",
    on: true,
    text: "",
    kind: "time",
    days: [6, 0],
    at: "23:45",
    zone: "Asia/Ho_Chi_Minh",
  },
  {
    id: "w3",
    on: true,
    text: "",
    kind: "time",
    days: [0, 1, 2, 3, 4, 5, 6],
    at: "00:05",
    zone: webWords.zoneHere(),
  },
  { id: "w4", on: true, text: "", kind: "time", days: [5, 1], at: "12:30", zone: "UTC" },
  {
    id: "w5",
    on: true,
    text: "",
    kind: "issue",
    repo: "owner/name",
    by: ["one", "two"],
    label: null,
  },
  { id: "w6", on: false, text: "", kind: "issue", repo: "owner/name", by: ["one"], label: "bug" },
  { id: "w7", on: true, text: "", kind: "program", name: "backup" },
  { id: "w8", on: true, text: "", kind: "chat" },
] as unknown as readonly contracts.AgentWake[];

describe("an agent in words", () => {
  test("its row: the mark, the line, its jobs' chats, what a search finds", () => {
    for (const row of ROWS) {
      expect(qt.markOf(row)).toBe(webWords.markOf(row) ?? "");
      expect(qt.rowLine(row, NOW)).toBe(webWords.rowLine(row, NOW));
      expect(qt.weekWords(row)).toBe(webWords.weekWords(row) ?? "");
      expect(qt.rowLabel(row, NOW)).toBe(webWords.rowLabel(row, NOW));
      expect(qt.chatsUnder(row)).toEqual(webWords.chatsUnder(row) as never);
      for (const words of ["", "keeper", "job 0", "nothing"])
        expect(qt.agentHolds(row, words)).toBe(webWords.agentHolds(row, words));
    }
  });

  test("what wakes it", () => {
    for (const wake of WAKES)
      expect(qt.wakeWords(wake, webWords.zoneHere())).toBe(webWords.wakeWords(wake));
    expect(qt.WAKE_KINDS.map(({ kind, label }) => ({ kind, label }))).toEqual(
      webWords.WAKE_KINDS.map(({ kind, label }) => ({ kind, label })),
    );
    expect(qt.WEEK).toEqual(webWords.WEEK as never);
  });

  test("its jobs: their order, how each stands, what gave it", () => {
    expect(qt.jobsInOrder(JOBS)).toEqual(webWords.jobsInOrder(JOBS) as never);
    for (const each of JOBS) {
      expect(qt.stateWords(each, NOW)).toBe(webWords.stateWords(each, NOW));
      expect(qt.whyWords(each)).toBe(webWords.whyWords(each));
      expect(qt.isOpen(each)).toBe(webWords.isOpen(each));
    }
  });

  test("a note: when it was written, and by which job while that is listed", () => {
    const jobs = [job({ thread: "t1", title: "Look at the boards" }), job({ thread: "t2" })];
    for (const thread of ["t1", "t2", "gone", null])
      for (const at of [NOW - MINUTE, NOW - DAY, NOW - 9 * DAY]) {
        const note = { id: "n1", text: "x", at, thread } as unknown as contracts.AgentNote;
        const by = webWords.jobOf(note, jobs);
        expect(qt.jobOf(note, jobs)).toBe(by);
        expect(qt.noteWords(note, by, NOW)).toBe(webWords.noteWords(note, by, NOW));
      }
  });

  test("a job on its way goes by its first line, until the page has it", () => {
    const presses = [
      { on: "call-1", makes: { agent: "keeper", text: "\n  Look at 12\nand 13" } },
      { on: "call-2", makes: { agent: "keeper", text: "" } },
      { on: "call-3", makes: { agent: "gym", text: "Another's" } },
    ];
    expect(qt.onItsWay(presses, "keeper", [], {})).toEqual([
      { id: "call-1", title: "Look at 12" },
      { id: "call-2", title: "A job" },
    ]);
    const there = job({});
    expect(qt.onItsWay(presses, "keeper", [there], { "call-1": there.id })).toEqual([
      { id: "call-2", title: "A job" },
    ]);
  });
});

describe("an agent's forms", () => {
  test("a new agent is the web's: its id by its name, what it may do, its limits", () => {
    const taken = ["board-keeper", "board-keeper-2", "agent"] as contracts.AgentId[];
    for (const name of ["Board keeper", " Ünïcode Größe ", "日本", "a".repeat(40), "Gym!"]) {
      const id = contracts.agentIdOf(name, taken);
      expect(qt.agentIdOf(name, taken)).toBe(id);
      const agent = qt.newAgent(name, " Does it. ", taken, NOW);
      expect(contracts.Agent.parse(agent)).toEqual(agent as never);
      expect(agent.can.tools).toEqual(
        webWords.TOOL_GROUPS.slice(0, 3).flatMap((group) => group.tools),
      );
    }
    for (const [name, brief] of [
      ["", ""],
      ["A", " "],
      [" ", "x"],
      ["A", "x"],
    ] as const)
      expect(qt.newAgentLacks(name, brief)).toBe(webForms.newAgentLacks(name, brief) ?? "");
    expect(qt.deleteWords("Gym")).toEqual(webForms.deleteWords("Gym"));
    expect([
      qt.NAME_MAX,
      qt.ABOUT_MAX,
      qt.BRIEF_MAX,
      qt.WAKES_MAX,
      qt.WAKE_TEXT_MAX,
      qt.AT_WORK_MAX,
    ]).toEqual([
      contracts.AGENT_NAME_MAX,
      contracts.AGENT_ABOUT_MAX,
      contracts.AGENT_BRIEF_MAX,
      contracts.AGENT_WAKES_MAX,
      contracts.AGENT_WAKE_TEXT_MAX,
      contracts.AGENTS_AT_WORK_MAX,
    ]);
  });

  test("a wake: what stands in its form, what it makes, what it lacks, a program's command", () => {
    expect(qt.WAKE_TEXT_LABELS).toEqual(webForms.WAKE_TEXT_LABELS as never);
    expect(qt.WAKE_HINTS).toEqual(webForms.WAKE_HINTS);
    for (const { kind } of webWords.WAKE_KINDS)
      expect(qt.wakeKind(kind)?.label).toBe(webForms.WAKE_TITLES[kind]);
    expect(qt.kindsToAdd(WAKES).map(({ kind }) => kind)).toEqual(
      webForms.kindsToAdd([...WAKES]).map(({ kind }) => kind) as never,
    );
    expect(qt.kindsToAdd([])).toHaveLength(4);
    for (const wake of [undefined, ...WAKES])
      expect(qt.wakeTyped(wake ?? null)).toEqual(webForms.wakeTyped(wake) as never);

    const forms = [
      {},
      { text: " Look at the board. ", days: [3, 1], at: "07:15" },
      { text: "x", days: [] },
      { repo: "https://github.com/owner/name", by: "@one, two  three", label: " bug " },
      { repo: "owner", by: "one" },
      { repo: "owner/name", by: "" },
      { repo: "owner/name", by: "o/ne" },
      { name: "Backup" },
      { name: "Night watch", text: "Go on." },
      { name: " " },
    ];
    const plain = (made: unknown): unknown => {
      if (typeof made === "string") return { refused: made };
      return { wake: { ...(made as object), id: "" } };
    };
    for (const wake of [undefined, ...WAKES])
      for (const form of forms) {
        const kinds =
          wake === undefined ? webWords.WAKE_KINDS.map(({ kind }) => kind) : [wake.kind];
        for (const kind of kinds) {
          const typed = { ...webForms.wakeTyped(wake), ...form };
          const web = webForms.wakeOf(kind, typed, [...WAKES], wake);
          const own = qt.wakeOf(kind, typed, WAKES, wake ?? null, webWords.zoneHere(), NOW);
          if (own.wake === undefined) expect(own).toEqual(plain(web) as never);
          else {
            expect({ wake: { ...own.wake, id: "" } }).toEqual(plain(web) as never);
            expect(own.wake.id).toBe(wake?.id ?? `w${NOW.toString(36)}`);
            expect(qt.withWake(WAKES, own.wake)).toEqual(
              webForms.withWake([...WAKES], own.wake as never) as never,
            );
          }
        }
      }
    for (const name of ["", "  ", "Night watch"])
      expect(qt.wakeCommand("keeper", name)).toBe(webForms.wakeCommand("keeper" as never, name));
  });

  test("what it may use: tools, folders, sites", () => {
    const can = {
      tools: ["read", "grep", "glob", "bash", "odd"],
      reads: ["/b", "/a"],
      writes: ["/c"],
      hosts: ["example.com"],
    } as unknown as contracts.Agent["can"];
    expect(qt.TOOL_GROUPS).toEqual(webWords.TOOL_GROUPS as never);
    expect(qt.REPO).toEqual(webWords.REPO);
    expect(qt.otherTools(can.tools)).toEqual(webWords.otherTools(can.tools) as never);
    webWords.TOOL_GROUPS.forEach((group, at) => {
      for (const on of [true, false])
        expect(qt.withTools(can, qt.TOOL_GROUPS[at], on)).toEqual(
          webForms.withTools(can, group, on),
        );
    });
    expect(qt.foldersOf(can)).toEqual(webForms.foldersOf(can) as never);
    for (const folder of ["/a", "/c", "/new"])
      for (const as of ["reads", "writes", null] as const)
        expect(qt.withFolder(can, folder, as)).toEqual(webForms.withFolder(can, folder, as));
    for (const typed of [
      "example.com",
      " https://Example.com/a/b ",
      "*",
      "*.example.com",
      "host:8080",
      "a b",
      "",
      "*x",
    ])
      expect(qt.siteOf(typed)).toBe(webForms.siteOf(typed));
    expect(qt.SITE_REFUSED).toBe(webForms.SITE_REFUSED);
    expect(qt.withSite(can, "example.com")).toBe(can);
    expect(qt.withoutSite(qt.withSite(can, "a.b"), "example.com").hosts).toEqual(["a.b"]);
  });

  test("how much: the model, jobs a day, dollars in seven days", () => {
    expect(qt.LIMITS).toEqual(webForms.LIMITS as never);
    const agent = qt.newAgent("A", "x", [], NOW) as unknown as contracts.Agent;
    for (const limit of ["jobsADay", "dollarsAWeek"] as const)
      for (const typed of ["", " ", "8", "8.4", "0", "0.01", "200", "201", "x", "1e3", "100001"]) {
        const web = webForms.limitOf(limit, typed);
        const own = qt.limitOf(limit, typed);
        if (typeof web === "string") expect(own).toEqual({ refused: web });
        else expect(qt.withFields(agent, own.fields)).toEqual(web(agent));
      }
    const models = [
      { provider: "a", modelId: "m1", name: "One" },
      { provider: "b", modelId: "m2", name: "" },
    ] as unknown as readonly contracts.UsableModel[];
    for (const chosen of [null, "a/m1", "gone/x"])
      expect(qt.modelsToChoose(models, chosen)).toEqual(
        webForms.modelsToChoose(models, chosen) as never,
      );
  });
});
