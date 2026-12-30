import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expectInNotices } from "./notices";
import { expect, type RealApp, realTest, startNewChat } from "./real-omp";

/**
 * The new UI's message box (`apps/ui`, under `/v2/`) on real omp: the `/` command menu, `@` file mentions, `!` runs
 * in bash shown as run boxes, and what a built-in command prints.
 */
realTest.describe("new UI commands, mentions and shell runs", () => {
  realTest.setTimeout(240_000);
  realTest.use({
    seedWorkspace: { files: { "src/parser.ts": "export const parse = 1;\n" }, gitRepo: true },
  });

  async function newChat(realApp: RealApp): Promise<Page> {
    const page = await realApp.open({ path: "/" });
    await startNewChat(page);
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
      "data-live",
      "true",
      { timeout: 120_000 },
    );
    return page;
  }

  realTest(
    "Enter on a command typed before omp's commands came waits for them and picks its row",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      await box.fill("/ret");
      await box.press("Enter");
      await expect(box).toHaveValue("/retry ");
      await expect(page.getByRole("listbox", { name: "omp's commands" })).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a command omp does not have, entered before its commands came, is sent as it is",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      await box.fill("/nosuchcommand");
      await box.press("Enter");
      await expect(page.getByRole("region", { name: "Transcript" })).toContainText("pong", {
        timeout: 60_000,
      });
      await expect(box).toHaveValue("");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "`/compact` says at once that it sums the chat up, a Stop ends that, and its row comes with its end",
    async ({ realApp }) => {
      await appendFile(
        join(realApp.agentDir, "config.yml"),
        "\ncompaction:\n  keepRecentTokens: 1\n",
      );
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      const shown = page.getByRole("region", { name: "Transcript" });
      const say = async (words: string): Promise<void> => {
        await box.fill(words);
        await box.press("Enter");
      };
      const replies = page.getByText("pong", { exact: true });
      // The made-up model takes six seconds over the summary of a chat that says so.
      await say("slow_summary, please");
      await expect(replies).toHaveCount(1, { timeout: 60_000 });
      await say("and more");
      await expect(replies).toHaveCount(2, { timeout: 60_000 });

      const line = page.getByRole("status").filter({ hasText: "Compacting the chat" });
      await say("/compact the words");
      await expect(line).toBeVisible();
      await page.getByRole("button", { name: "Stop", exact: true }).click();
      await expect(line).toHaveCount(0, { timeout: 4_000 });
      await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
      await expect(shown).not.toContainText("context compacted");

      await say("/compact the words");
      await expect(line).toBeVisible();
      await expect(shown).toContainText("context compacted", { timeout: 30_000 });
      await expect(line).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest("`/` lists omp's commands and `@` lists the folder's files", async ({ realApp }) => {
    const page = await newChat(realApp);
    const box = page.getByRole("textbox", { name: "Message" });

    await box.pressSequentially("/ret");
    const commands = page.getByRole("listbox", { name: "omp's commands" });
    await expect(commands.getByRole("option", { name: /^\/retry/ })).toBeVisible({
      timeout: 30_000,
    });
    await box.press("Enter");
    await expect(box).toHaveValue("/retry ");
    await expect(commands).toHaveCount(0);

    await box.fill("");
    await box.pressSequentially("/");
    await expect(commands).toBeVisible();
    await box.press("Escape");
    await expect(commands).toHaveCount(0);
    await expect(box).toHaveValue("/");
    // Once that `/` is gone, a new one opens the menu again.
    await box.fill("");
    await box.pressSequentially("/");
    await expect(commands).toBeVisible();
    await box.press("Escape");

    await box.fill("");
    await box.pressSequentially("look at @pars");
    const files = page.getByRole("listbox", { name: "Files to mention" });
    await expect(files.getByRole("option", { name: /src\/parser\.ts/ })).toBeVisible({
      timeout: 30_000,
    });
    await box.press("Enter");
    await expect(box).toHaveValue("look at @src/parser.ts ");

    expect(realApp.problems).toEqual([]);
  });

  realTest(
    "a frame that comes late after a picked row leaves the caret where the typing since put it, and the next menu works",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      await box.pressSequentially("/ret");
      const commands = page.getByRole("listbox", { name: "omp's commands" });
      await expect(commands.getByRole("option", { name: /^\/retry/ })).toBeVisible({
        timeout: 30_000,
      });
      // A busy page (a long task while it loads): the frames after the pick come only once the box was cleared and
      // typed in again.
      await page.evaluate(() => {
        const held: FrameRequestCallback[] = [];
        Object.assign(window, { heldFrames: held, ownFrame: window.requestAnimationFrame });
        window.requestAnimationFrame = (callback) => held.push(callback);
      });
      await box.press("Enter");
      await expect(box).toHaveValue("/retry ");
      await box.fill("");
      await box.pressSequentially("look at @pars");
      await page.evaluate(() => {
        const { heldFrames, ownFrame } = window as unknown as {
          readonly heldFrames: FrameRequestCallback[];
          readonly ownFrame: typeof requestAnimationFrame;
        };
        window.requestAnimationFrame = ownFrame;
        for (const callback of heldFrames.splice(0)) callback(performance.now());
      });
      await expect
        .poll(() => box.evaluate((area) => (area as HTMLTextAreaElement).selectionStart))
        .toBe("look at @pars".length);
      await page
        .getByRole("listbox", { name: "Files to mention" })
        .getByRole("option", { name: /src\/parser\.ts/ })
        .click();
      await expect(box).toHaveValue("look at @src/parser.ts ");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "`!` runs a command in bash as a run box, Stop ends one, `!!` keeps one out of context, and a command's output shows until dismissed",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });

      // The box's caption shows the command; only bash's output says "hello-42". The chat has no reply yet, so omp has
      // not written its file: the box comes from omp's own result.
      await box.fill("!echo hello-$((40+2))");
      await expect(page.getByText("bash", { exact: true })).toBeVisible();
      await box.press("Enter");
      const run = page.getByRole("figure", { name: "Shell run: echo hello-$((40+2))" });
      await expect(run).toContainText("hello-42", { timeout: 60_000 });
      await expect(run).toContainText("exit 0");
      await expect(box).toHaveValue("");

      await box.fill("!sleep 30; echo late-$((1+1))");
      await box.press("Enter");
      const slow = page.getByRole("figure", { name: "Shell run: sleep 30; echo late-$((1+1))" });
      await expect(slow).toContainText("running…", { timeout: 30_000 });
      await slow.getByRole("button", { name: "Stop the command" }).click();
      await expect(slow).toContainText("cancelled", { timeout: 20_000 });
      await expect(slow).not.toContainText("late-2");

      await box.fill("!!echo kept-out");
      await expect(page.getByText("bash · not in context")).toBeVisible();
      await box.press("Enter");
      const hidden = page.getByRole("figure", { name: "Shell run: echo kept-out" });
      await expect(hidden).toContainText("exit 0", { timeout: 60_000 });
      await expect(hidden).toContainText("not in context");
      await box.fill("/tools");
      await box.press("Escape");
      await box.press("Enter");
      const dismiss = page.getByRole("button", { name: "Dismiss" });
      await expect(dismiss).toBeVisible({ timeout: 60_000 });
      await dismiss.click();
      await expect(dismiss).toHaveCount(0);

      expect(realApp.problems).toEqual([]);
    },
  );
  realTest.describe("an extension that adds to the `@` menu", () => {
    // As in omp's terminal: the extension stacks a provider at session start, offering notes after an `@word`.
    realTest.use({
      // Without it the fake provider's setup turns off omp's own discovery, which loads the agent folder's extensions.
      serverEnv: { FAKE_OPENAI_ENABLE_RULES: "1" },
      seedExtensions: {
        "notes.ts": `export default function notes(pi) {
  pi.on("session_start", async (_event, ctx) => {
    ctx.ui.addAutocompleteProvider((current) => ({
      ...current,
      async getSuggestions(lines, line, col, signal) {
        const at = /@(\\w+)$/.exec(lines[line].slice(0, col));
        if (!at || !"lab report".includes(at[1].toLowerCase())) return current.getSuggestions(lines, line, col, signal);
        return { prefix: at[0], items: [{ value: "n1", label: "Lab report", description: "note from Notes" }] };
      },
      applyCompletion(lines, line, col, item, prefix) {
        const next = [...lines];
        const insert = "@[" + item.label + "](note:" + item.value + ") ";
        next[line] = lines[line].slice(0, col - prefix.length) + insert + lines[line].slice(col);
        return { lines: next, cursorLine: line, cursorCol: col - prefix.length + insert.length };
      },
    }));
  });
}
`,
      },
    });

    realTest(
      "its rows follow the folder's files, and taking one puts its text in the box",
      async ({ realApp }) => {
        const page = await newChat(realApp);
        const box = page.getByRole("textbox", { name: "Message" });

        await box.pressSequentially("read @lab");
        const menu = page.getByRole("listbox", { name: "Files and more to mention" });
        const note = menu.getByRole("option", { name: /Lab report.*note from Notes/ });
        await expect(note).toBeVisible({ timeout: 30_000 });
        await note.click();
        // The box shows the mention's label; the link goes out with the message (#54, mentionLabels.ts).
        await expect(box).toHaveValue("read @Lab report ");
        await expect(menu).toHaveCount(0);

        // A word the extension does not know: the folder's files alone, under their usual name.
        await box.fill("");
        await box.pressSequentially("look at @pars");
        const files = page.getByRole("listbox", { name: "Files to mention" });
        await expect(files.getByRole("option", { name: /src\/parser\.ts/ })).toBeVisible({
          timeout: 30_000,
        });
        await expect(files.getByRole("option")).toHaveCount(1);

        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "a Workbench box's `@` offers the chat's files and the extension's rows, and the thread gets the link",
      async ({ realApp }) => {
        const page = await newChat(realApp);
        const box = page.getByRole("textbox", { name: "Message", exact: true });
        await box.fill("hello");
        await box.press("Enter");
        const transcript = page.getByRole("region", { name: "Transcript" });
        await expect(transcript.getByText("pong")).toBeVisible({ timeout: 90_000 });
        await page
          .getByRole("navigation", { name: "Side panel" })
          .getByRole("button", { name: "Workbench", exact: true })
          .click();
        const panel = page
          .getByRole("complementary", { name: "Side panel" })
          .getByRole("tabpanel", { name: "Workbench" });
        const message = panel.getByRole("textbox", { name: "Message the Workbench" });

        // `/` is no command here: the text goes to the chat as a thread, not run.
        await message.pressSequentially("/ret");
        await expect(page.getByRole("listbox", { name: "omp's commands" })).toHaveCount(0);
        await message.fill("");

        await message.pressSequentially("see @pars");
        const files = page.getByRole("listbox", { name: "Files to mention" });
        await expect(files.getByRole("option", { name: /src\/parser\.ts/ })).toBeVisible({
          timeout: 30_000,
        });
        await message.press("Enter");
        await expect(message).toHaveValue("see @src/parser.ts ");

        await message.pressSequentially("and @lab");
        const menu = page.getByRole("listbox", { name: "Files and more to mention" });
        const note = menu.getByRole("option", { name: /Lab report.*note from Notes/ });
        await expect(note).toBeVisible({ timeout: 30_000 });
        await note.click();
        await expect(message).toHaveValue("see @src/parser.ts and @Lab report ");

        // Sent: a thread opens and its chat gets the words. The thread shows by itself when the server answers at once,
        // else its row is opened.
        await message.press("Enter");
        const thread = panel.getByRole("region", { name: /^Thread: see @src\/parser\.ts/ });
        const row = panel.getByRole("button", { name: /^see @src\/parser\.ts/ }).first();
        await expect(thread.or(row).first()).toBeVisible({ timeout: 30_000 });
        if (!(await thread.isVisible())) await row.click();
        await expect(thread).toBeVisible({ timeout: 30_000 });
        await expectInNotices(transcript, "see @src/parser.ts and @");

        expect(realApp.problems).toEqual([]);
      },
    );
  });
});
