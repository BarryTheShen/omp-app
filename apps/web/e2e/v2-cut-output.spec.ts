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
