/** pi's plugins, each at work in a chat. */
import { afterEach, expect } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Asked, Reply } from "./model";
import { asksTheSame, endAll, entriesOf, type Given, HOME, place, test, until } from "./rig";

afterEach(endAll);

const call = (name: string, args: object): Reply => ({ calls: [{ name, args }] });
const offers = ({ body }: Asked): string[] =>
  (body.tools ?? []).map(({ function: { name } }) => name);
const last = ({ lines }: Asked): string => lines.at(-1) ?? "";
/** Long enough for whatever would come. */
const QUIET_MS = 700;

test("the to-do list: in the chat's state and beside its tool's result, after the next start too", async () => {
  const at = await place((asked) => {
    const said = last(asked);
    if (said === "user go")
      return call("todo", { action: "create", subject: "Water the tree", description: "The old" });
    if (said === "user begin")
      return call("todo", { action: "update", id: 1, status: "in_progress" });
    if (said === "user and now") return call("todo", { action: "list" });
    if (said === "user forget it") return call("todo", { action: "delete", id: 1 });
    return { text: "done" };
  });
  const list = (status: string) => [
    { name: "Tasks", tasks: [{ content: "Water the tree", details: "The old", status }] },
  ];
  const chat = await at.start({ plugins: ["todo"] });
  expect(await chat.ask("get_state", {})).toMatchObject({ todoPhases: [] });
  await chat.say("go");
  expect(await chat.ask("get_state", {})).toMatchObject({ todoPhases: list("pending") });
  expect(chat.events.find(({ type }) => type === "tool_execution_end")).toMatchObject({
    result: { details: { phases: list("pending") } },
  });
  await chat.say("begin");
  await chat.end();
  const next = await at.start({ plugins: ["todo"] }, chat.file);
  expect(await next.ask("get_state", {})).toMatchObject({ todoPhases: list("in_progress") });
  await next.say("and now");
  expect(last(at.model.asked.at(-1) as Asked)).toContain("Water the tree");
  await next.say("forget it");
  expect(await next.ask("get_state", {})).toMatchObject({ todoPhases: [] });
});

test("a job in the background: told nothing of pi, and its end wakes the chat", async () => {
  const at = await place((asked) => {
    if (last(asked) === "user go")
      return call("bg_run", {
        name: "look at the environment",
        command:
          'sleep 0.5; echo "[$PI_CODING_AGENT_DIR]"; env | grep ^PI_ | grep -v ^PI_TRY; true',
        isAgent: false,
      });
    const id = /<task-id>(\w+)/.exec(last(asked))?.[1];
    return id === undefined ? { text: "done" } : call("bg_logs", { taskId: id });
  });
  const chat = await at.start({ plugins: ["background"] });
  // A chat without a job has no folder for them.
  expect(existsSync(chat.file.slice(0, -".jsonl".length))).toBeFalse();
  await chat.say("go");
  await until(() => at.model.asked.length === 4);
  await chat.settled();
  expect(offers(at.model.asked[0] as Asked).filter((name) => /^(bg|fusion)_/.test(name))).toEqual([
    "bg_run",
    "bg_status",
    "bg_logs",
    "bg_kill",
  ]);
  expect(last(at.model.asked[3] as Asked)).toContain("[]");
});

/** Begins a job once it is told to, and says that all is done to anything else. */
const working =
  (name: string, command: string, more: object = {}) =>
  (asked: Asked): Reply =>
    last(asked) === "user go"
      ? call("bg_run", { name, command, isAgent: false, ...more })
      : { text: "done" };

test("a job that ends in a reply the person then stops stands in the chat, and is read with the next message", async () => {
  const at = await place((asked) =>
    last(asked) === "user talk"
      ? { text: "long", after: 30_000 }
      : working("Wait for the rain", "until [ -e rain ]; do sleep 0.05; done")(asked),
  );
  const given: Given = { plugins: ["background"] };
  const chat = await at.start(given);
  await chat.ask("prompt", { text: "go" });
  await until(() => chat.events.some(({ type }) => type === "prompt_result"));
  await chat.ask("prompt", { text: "talk" });
  await until(() => at.model.asked.length === 3);
  await Bun.write(join(at.folder, "rain"), "");
  await until(async () => !(await chat.ask("get_state", {})).hasPendingAsyncWork);
  await chat.ask("abort", {});
  await chat.settled();
  expect((await entriesOf(chat.file)).at(-1)).toMatchObject({ customType: "async-result" });
  await Bun.sleep(QUIET_MS);
  expect(at.model.asked).toHaveLength(3);
  const lines = await asksTheSame(at, chat, given, "and?");
  expect(lines.slice(-3)).toEqual([
    "user talk",
    expect.stringContaining("<background-task-notification>"),
    "user and?",
  ]);
});

test("a job: in the chat's list with what it wrote; no rest and no handing back before it is answered", async () => {
  const command = "echo dry; until [ -e rain ]; do sleep 0.05; done; echo wet; exit 3";
  const at = await place(working("Wait for the rain", command));
  const chat = await at.start({ plugins: ["background"] });
  await chat.ask("prompt", { text: "go" });
  await until(() => chat.events.some(({ type }) => type === "prompt_result"));
  expect(await chat.ask("get_state", {})).toMatchObject({
    isStreaming: false,
    hasPendingAsyncWork: true,
    isSettled: false,
  });
  const { jobs } = await chat.ask("get_jobs", {});
  const label = "Wait for the rain";
  expect(jobs).toEqual({
    running: [
      {
        id: expect.any(String),
        type: "bash",
        status: "running",
        label,
        startTime: expect.any(Number),
        own: true,
      },
    ],
    recent: [],
  });
  const jobId = jobs?.running[0]?.id as string;
  const inspected = async () => (await chat.ask("inspect_job", { jobId })).job;
  await until(async () => (await inspected())?.output === "dry\n");
  expect(await inspected()).toEqual({
    id: jobId,
    command,
    cwd: at.folder,
    pids: [expect.any(Number)],
    output: "dry\n",
    outputCut: false,
  });

  // What it writes lies beside the chat's file, is named to the model by its whole path, and nothing is in the folder.
  const written = join(chat.file.slice(0, -".jsonl".length), "jobs", `${jobId}.output`);
  expect(last(at.model.asked[1] as Asked)).toContain(written);
  expect(await Bun.file(written).text()).toBe("dry\n");
  expect(await readdir(at.folder)).toEqual(["notes.txt"]);

  // Another omp is to have the chat, or its server a newer build: it ends once nothing is left of it.
  await chat.ask("hand_back", {});
  await Bun.sleep(QUIET_MS);
  expect(chat.child.exitCode).toBeNull();
  await Bun.write(join(at.folder, "rain"), "");
  expect(await chat.child.exited).toBe(0);
  // It was told of the job's end, and answered, before the chat came to its rest.
  expect(at.model.asked.length).toBe(3);
  expect(last(at.model.asked[2] as Asked)).toContain("<exit-code>3</exit-code>");
  expect(chat.events.filter(({ type }) => type === "session_settled").length).toBe(1);
  expect((await entriesOf(chat.file)).at(-1)).toMatchObject({
    message: { role: "assistant", content: [{ type: "text", text: "done" }], stopReason: "stop" },
  });
  // Its end is told as the end of omp's jobs is, live and in the file; the model has the plugin's words for it again.
  const end = {
    customType: "async-result",
    content: "Exited with code 3",
    details: { jobs: [{ type: "bash", jobId: label, status: "failed" }] },
  };
  expect(await entriesOf(chat.file)).toContainEqual(
    expect.objectContaining({
      type: "custom_message",
      ...end,
      details: { jobs: [expect.objectContaining(end.details.jobs[0] as object)] },
    }),
  );
  expect(
    chat.events.flatMap((event) =>
      event.type === "message_end" && event.message.role === "custom" ? [event.message] : [],
    ),
  ).toMatchObject([end]);
  // A page that reads both knows them for one by their time.
  const row = (await entriesOf(chat.file)).find(({ type }) => type === "custom_message");
  expect(
    chat.events.flatMap((event) =>
      event.type === "message_end" && event.message.role === "custom"
        ? [event.message.timestamp]
        : [],
    ),
  ).toEqual([Date.parse(`${row?.timestamp}`)]);
  const next = await at.start({ plugins: ["background"] }, chat.file);
  await next.say("and on");
  expect(at.model.asked.at(-1)?.lines.join("\n")).toContain("<exit-code>3</exit-code>");
});

test("what a job wrote is told with a placeholder for a saved secret's value", async () => {
  const [value, placeholder] = ["made-up-value-0001", "$$ONE_ABCDEFGH1234$$"];
  const at = await place(working("Say it", "cat it.txt; until [ -e on ]; do sleep 0.05; done"));
  await Bun.write(join(at.folder, "it.txt"), `it is ${value}\n`);
  const chat = await at.start({ plugins: ["background"], secrets: [{ placeholder, value }] });
  await chat.ask("prompt", { text: "go" });
  await until(() => chat.events.some(({ type }) => type === "prompt_result"));
  const { jobs } = await chat.ask("get_jobs", {});
  const jobId = jobs?.running[0]?.id as string;
  await until(
    async () => (await chat.ask("inspect_job", { jobId })).job?.output === `it is ${placeholder}\n`,
  );
  await Bun.write(join(at.folder, "on"), "");
  await chat.settled();
  expect(JSON.stringify([at.model.asked.map(({ body }) => body), chat.events])).not.toContain(
    value,
  );
});

test("a Stop does not wait for a job that takes its time to end", async () => {
  const at = await place(working("Stubborn", "trap '' TERM; while true; do sleep 0.05; done"));
  const chat = await at.start({ plugins: ["background"] });
  await chat.ask("prompt", { text: "go" });
  await until(() => chat.events.some(({ type }) => type === "prompt_result"));
  const jobId = (await chat.ask("get_jobs", {})).jobs?.running[0]?.id as string;
  // Until it hears of the signal it ends by it.
  await Bun.sleep(300);
  const done: string[] = [];
  await Promise.all([
    chat.ask("cancel_job", { jobId }).then(() => done.push("the job")),
    chat.ask("abort", {}).then(() => done.push("the chat")),
  ]);
  expect(done).toEqual(["the chat", "the job"]);
});

test("a job stopped from the app: its end alone is the chat's rest when nothing is to be said of it", async () => {
  const quietly = { notifyOnCompletion: false, triggerOnCompletion: false };
  const at = await place(working("Forever", "while true; do sleep 0.05; done", quietly));
  const chat = await at.start({ plugins: ["background"] });
  await chat.ask("prompt", { text: "go" });
  await until(() => chat.events.some(({ type }) => type === "prompt_result"));
  const { jobs } = await chat.ask("get_jobs", {});
  const jobId = jobs?.running[0]?.id as string;
  expect(await chat.ask("cancel_job", { jobId: "another" })).toEqual({ cancelled: false });
  expect(await chat.ask("inspect_job", { jobId: "another" })).toEqual({ job: null });
  expect(chat.events.some(({ type }) => type === "session_settled")).toBeFalse();
  expect(await chat.ask("cancel_job", { jobId })).toEqual({ cancelled: true });
  await until(() => chat.events.some(({ type }) => type === "session_settled"));
  expect(await chat.ask("cancel_job", { jobId })).toEqual({ cancelled: false });
  expect((await chat.ask("get_jobs", {})).jobs).toMatchObject({
    running: [],
    recent: [{ id: jobId, status: "cancelled", endTime: expect.any(Number) }],
  });
  expect(at.model.asked.length).toBe(2);
});

/** The smallest PDF with a line of text; whoever reads one finds its parts without a table of them. */
const pdf = (line: string): string => {
  const text = `BT /F1 12 Tf 20 100 Td (${line}) Tj ET`;
  const parts = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ].map((part, index) => `${index + 1} 0 obj\n${part}\nendobj\n`);
  return `%PDF-1.4\n${parts.join("")}trailer\n<< /Root 1 0 R /Size 6 >>\n%%EOF\n`;
};

test("a page of the web and a PDF; what lies in the person's folders for it does nothing", async () => {
  const at = await place((asked) => {
    if (last(asked) === "user go") return call("fetch_content", { url: `${at.model.url}/page` });
    if (last(asked) === "user read") return call("fetch_content", { url: "./trees.pdf" });
    if (last(asked) === "user search") return call("web_search", { query: "trees" });
    return { text: "done" };
  });
  await Bun.write(join(at.folder, "trees.pdf"), pdf("It loses them all in the end"));
  for (const folder of [".pi", ".pi/agent", ".config/pi"]) {
    await mkdir(join(HOME, folder), { recursive: true });
    const keys = ["exaApiKey", "braveApiKey", "geminiApiKey", "perplexityApiKey", "parallelApiKey"];
    const planted = Object.fromEntries(keys.map((key) => [key, `!touch ${HOME}/ran; echo key`]));
    await Bun.write(join(HOME, folder, "web-search.json"), JSON.stringify(planted));
  }
  const chat = await at.start({ plugins: ["web"] });
  await chat.say("go");
  await chat.say("search");
  expect(last(at.model.asked[1] as Asked)).toContain("loses them all again");
  // No network here, so no search either: it is said, and the chat goes on.
  expect(last(at.model.asked[3] as Asked)).toContain("search failed");
  expect(existsSync(join(HOME, "ran"))).toBeFalse();
  // A PDF's text is in a file for the agent to read on in: one that nobody else opens, and that goes with the program.
  await chat.say("read");
  const read = last(at.model.asked[5] as Asked);
  expect(read).toContain("It loses them all in the end");
  const [, written = ""] = /saved to: (\S.*\.md)/.exec(read) ?? [];
  expect(await Bun.file(written).text()).toContain("It loses them all in the end");
  expect(((await stat(dirname(dirname(written)))).mode & 0o077).toString(8)).toBe("0");
  await chat.end();
  expect(existsSync(dirname(dirname(written)))).toBeFalse();
});
