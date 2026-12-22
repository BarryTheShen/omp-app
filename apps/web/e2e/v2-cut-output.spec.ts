import { expect, realTest } from "./real-omp";

/**
 * A chat's windows bring each tool's output cut to its head and tail (2 KB), as a closed card shows none of it: older
 * messages then cost a fraction of the bytes. An opened card reads the whole output and shows all of it.
 */
const LINES = 400;
// A bash card shows its output's first 12 lines, then a button for the rest.
const SHOWN = 12;
const output = Array.from({ length: LINES }, (_, at) =>
  at === LINES / 2 ? "MIDDLE-MARK" : `line-${String(at).padStart(4, "0")}`,
).join("\n");

realTest.describe("new UI: a saved `!` run in a chat's windows", () => {
  realTest.use({
    seedEntries: {
      entries: [
        {
          type: "message",
          message: {
            role: "user",
            content: [{ type: "text", text: "Run the count" }],
            timestamp: 1,
          },
        },
        {
          type: "message",
          message: {
            role: "bashExecution",
            command: "seq 400",
            output,
            exitCode: 0,
            cancelled: false,
            truncated: false,
            timestamp: 2,
          },
        },
      ],
    },
  });

  realTest(
    "a run whose output came cut shows all of it on Show all output",
    async ({ realApp }) => {
      realTest.setTimeout(180_000);
      const page = await realApp.open({ path: "/" });
      const transcript = page.getByRole("region", { name: "Transcript" });
      await page
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^Run the count/ })
        .click();
      const run = transcript.getByRole("figure", { name: "Shell run: seq 400" });
      await expect(run).toBeVisible({ timeout: 60_000 });
      await expect(run.getByText("MIDDLE-MARK")).toHaveCount(0);
      await run.getByRole("button", { name: "Show all output" }).click();
      await expect(run.getByText("MIDDLE-MARK")).toHaveCount(1);
      await expect(run.getByText(/bytes left out/)).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );
});

realTest.describe("new UI: a reply's thinking in a chat's windows", () => {
  const thinking = `${"I weigh the options. ".repeat(40)}THINK-MARK${" and then decide.".repeat(20)}`;
  realTest.use({
    seedEntries: {
      entries: [
        {
          type: "message",
          message: {
            role: "user",
            content: [{ type: "text", text: "Think it over" }],
            timestamp: 1,
          },
        },
        {
          type: "message",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking },
              { type: "text", text: "Here is my answer." },
            ],
            api: "openai-completions",
            provider: "fake",
            model: "fake-model",
            usage: {
              input: 1,
              output: 1,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 2,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: "stop",
            timestamp: 2,
          },
        },
      ],
    },
  });

  realTest(
    "an opened thinking block shows all of it, which the window brought cut",
    async ({ realApp }) => {
      realTest.setTimeout(180_000);
      const page = await realApp.open({ path: "/" });
      const transcript = page.getByRole("region", { name: "Transcript" });
      await page
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^Think it over/ })
        .click();
      await expect(transcript.getByText("Here is my answer.")).toBeVisible({ timeout: 60_000 });
      await transcript.getByRole("button", { name: "thinking" }).click();
      await expect(transcript.getByText(/THINK-MARK/)).toBeVisible({ timeout: 30_000 });
      await expect(transcript.getByText(/and then decide\.$/)).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );
});

realTest.describe("new UI: a to-do call's list in a chat's windows", () => {
  realTest.use({
    seedToolResults: {
      results: [
        {
          toolName: "todo",
          args: { ops: [{ op: "start", task: "Write the tests" }] },
          result: {
            content: [{ type: "text", text: "Started." }],
            details: {
              phases: [
                {
                  name: "Build",
                  tasks: [
                    { content: "Write the tests", status: "in_progress" },
                    { content: "PHASE-ONLY-TASK", status: "pending" },
                  ],
                },
              ],
            },
          },
          isError: false,
        },
      ],
    },
  });

  realTest(
    "an opened to-do card shows the whole list, which the window left out",
    async ({ realApp }) => {
      realTest.setTimeout(180_000);
      const page = await realApp.open({ path: "/" });
      const transcript = page.getByRole("region", { name: "Transcript" });
      await page
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^sample 0: todo/ })
        .click();
      await expect(transcript.getByText("end of sample 0")).toBeVisible({ timeout: 60_000 });
      await transcript.locator(".tv-head").first().click();
      await expect(transcript.getByText("PHASE-ONLY-TASK")).toBeVisible({ timeout: 30_000 });
      expect(realApp.problems).toEqual([]);
    },
  );
});

realTest.describe("new UI: tool outputs in a chat's windows", () => {
  realTest.use({
    seedToolResults: {
      results: [
        {
          toolName: "bash",
          args: { command: "seq 400" },
          result: { content: [{ type: "text", text: output }], details: { exitCode: 0 } },
          isError: false,
        },
      ],
    },
  });

  realTest(
    "an opened card shows the whole output, which the window brought cut",
    async ({ realApp }) => {
      realTest.setTimeout(180_000);
      const page = await realApp.open({ path: "/" });
      const transcript = page.getByRole("region", { name: "Transcript" });
      await page
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^sample 0: bash/ })
        .click();
      await expect(transcript.getByText("end of sample 0")).toBeVisible({ timeout: 60_000 });

      await transcript.locator(".tv-head").first().click();
      // The whole output's lines, not the cut one's: the card read it when opened.
      const more = transcript.getByRole("button", { name: `⋯ ${LINES - SHOWN} more lines` });
      await expect(more).toBeVisible({ timeout: 30_000 });
      await more.click();
      await expect(transcript.getByText("MIDDLE-MARK")).toBeVisible();
      await expect(transcript.getByText(/bytes left out/)).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );
});

realTest.describe("new UI: a run of steps and a notice in a chat's windows", () => {
  const thinking = `${"I weigh the options. ".repeat(20)}GROUP-THINK-MARK`;
  const command = `echo ${"a-long-argument ".repeat(20)}COMMAND-MARK`;
  const step = (id: string, args: Record<string, unknown>, timestamp: number) => [
    {
      type: "message",
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking },
          { type: "toolCall", id, name: "bash", arguments: args },
        ],
        api: "openai-completions",
        provider: "fake",
        model: "fake-model",
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "toolUse",
        timestamp,
      },
    },
    {
      type: "message",
      message: {
        role: "toolResult",
        toolCallId: id,
        toolName: "bash",
        content: [{ type: "text", text: `result of ${id}\nOUTPUT-MARK-${id}` }],
        details: { exitCode: 0 },
        isError: false,
        timestamp: timestamp + 1,
      },
    },
  ];
  realTest.use({
    seedEntries: {
      entries: [
        {
          type: "message",
          message: {
            role: "user",
            content: [{ type: "text", text: "Two steps please" }],
            timestamp: 1,
          },
        },
        ...step("call-one", { command }, 2),
        ...step("call-two", { command: "true" }, 4),
        {
          type: "custom_message",
          customType: "async-result",
          display: true,
          details: { jobs: [{ jobId: "job-1", type: "bash", durationMs: 1200 }] },
          content: `<system-notice>\nBackground job job-1 (bash) has completed.\n${"delivered line\n".repeat(80)}NOTICE-MARK\n</system-notice>`,
        },
      ],
    },
  });

  realTest(
    "each part opened shows all of it, and none of it came with the chat",
    async ({ realApp }) => {
      realTest.setTimeout(180_000);
      const page = await realApp.open({ path: "/" });
      // What the page got of the chat's file, before anything is opened.
      const got: string[] = [];
      page.on("websocket", (socket) =>
        socket.on("framereceived", ({ payload }) => got.push(String(payload))),
      );
      await page.reload();
      const transcript = page.getByRole("region", { name: "Transcript" });
      await page
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^Two steps please/ })
        .click();
      const group = transcript.getByRole("button", { name: /2 tool calls/ });
      await expect(group).toBeVisible({ timeout: 60_000 });
      const windows = got.filter((frame) => frame.includes("call-one"));
      expect(windows.length).toBeGreaterThan(0);
      for (const mark of ["GROUP-THINK-MARK", "COMMAND-MARK", "OUTPUT-MARK", "NOTICE-MARK"])
        expect([mark, windows.some((frame) => frame.includes(mark))]).toEqual([mark, false]);

      await group.click();
      await transcript.getByRole("button", { name: "thinking" }).first().click();
      await expect(transcript.getByText(/GROUP-THINK-MARK/)).toBeVisible({ timeout: 30_000 });
      await transcript.getByRole("button", { name: /^bash echo/ }).click();
      await expect(transcript.getByText(/COMMAND-MARK/)).toBeVisible({ timeout: 30_000 });
      await expect(transcript.getByText(/OUTPUT-MARK-call-one/)).toBeVisible();
      await transcript.getByRole("button", { name: /job-1/ }).click();
      await expect(transcript.getByText(/NOTICE-MARK/)).toBeVisible({ timeout: 30_000 });
      expect(realApp.problems).toEqual([]);
    },
  );
});
