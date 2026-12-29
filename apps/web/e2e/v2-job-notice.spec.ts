import { test } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * The new UI's background job notices on real omp: a job that finished shows as omp's terminal shows it (one
 * "Background job completed" row with its type, id and how long it ran; since omp 19.4.2 the id is readable, named
 * after the command, such as `sleep`), not as the text omp hands the model; the row folds out that text.
 */
realTest.describe("new UI background job notices", () => {
  realTest.setTimeout(240_000);

  realTest("a finished background job is one folded row in omp's words", async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await startNewChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    // The fake model starts `sleep 2 && echo quick-done` in the background; omp delivers its end two seconds later.
    await box.fill("run_quick_background");
    await box.press("Enter");

    const transcript = page.getByRole("region", { name: "Transcript" });
    const row = transcript.getByRole("button", {
      name: /^Background job completed \[bash\] [a-z0-9][\w.-]*/,
    });
    await expect(row).toBeVisible({ timeout: 120_000 });
    await expect(row).toHaveAttribute("aria-expanded", "false");
    const delivered = page.locator('[data-custom-type="async-result"] pre');
    await expect(delivered).toHaveCount(0);
    // omp's wrapper and its line to the model are never shown.
    await expect(transcript.getByText(/system-notice|Resume your work/)).toHaveCount(0);

    await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(delivered).toContainText("quick-done");
    await expect(transcript.getByText(/system-notice|Resume your work/)).toHaveCount(0);

    expect(realApp.problems).toEqual([]);
  });

  realTest.describe("several that ended at once", () => {
    const jobs = ["16073615e2b960ff", "160736199a796100", "1607361d04396101"].map((id, at) => ({
      jobId: `jdgb-${id}`,
      type: "eval",
      status: at === 1 ? "failed" : "completed",
      durationMs: 3_100 + at * 100,
    }));
    realTest.use({
      seedEntries: {
        entries: [
          {
            type: "message",
            message: {
              role: "user",
              content: [{ type: "text", text: "Judge them all" }],
              timestamp: 1,
            },
          },
          {
            type: "custom_message",
            customType: "async-result",
            display: true,
            details: { jobs },
            content:
              "<system-notice>\n3 background jobs have completed.\nall of it\n</system-notice>",
          },
        ],
      },
    });

    realTest(
      "in a narrow window a job's name goes under its words, nearer to them than the next job is",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await page
          .getByRole("navigation", { name: "Chats" })
          .getByRole("button", { name: /^Judge them all/ })
          .click();
        const transcript = page.getByRole("region", { name: "Transcript" });
        const row = transcript.getByRole("button", { name: /^Background job completed/ });
        await expect(row).toBeVisible({ timeout: 60_000 });
        /** Of each job: where its words and its name begin and end. */
        const places = () =>
          Promise.all(
            jobs.map(async ({ jobId, status }, at) => {
              const words = row.getByText(`Background job ${status}`).nth(at === 2 ? 1 : 0);
              const [said, name] = [
                await words.boundingBox(),
                await row.getByText(jobId).boundingBox(),
              ];
              if (said === null || name === null) throw new Error(`${jobId} is not drawn`);
              return { said, name };
            }),
          );
        await page.screenshot({ path: test.info().outputPath("jobs-wide.png") });
        for (const { said, name } of await places())
          expect(Math.abs(name.y - said.y)).toBeLessThan(4);

        await page.setViewportSize({ width: 390, height: 844 });
        await expect
          .poll(async () => (await places()).map(({ said, name }) => name.y > said.y + 8))
          .toEqual([true, true, true]);
        await page.screenshot({ path: test.info().outputPath("jobs-narrow.png") });
        const narrow = await places();
        for (const [at, { said, name }] of narrow.entries()) {
          expect(Math.abs(name.x - said.x)).toBeLessThan(2);
          const next = narrow[at + 1];
          const within = name.y - said.y - said.height;
          if (next !== undefined)
            expect(next.said.y - name.y - name.height).toBeGreaterThan(within + 3);
        }
        expect(realApp.problems).toEqual([]);
      },
    );
  });
});
