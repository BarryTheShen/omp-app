import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { APP_ROOT, expect, realTest, startNewChat } from "./real-omp";
import { inked } from "./v2-pdf-checks";

/** Programs that stand in for LibreOffice and bubblewrap, which a test's computer need not have. */
const STAND_INS = resolve(APP_ROOT, "packages/server/test/fixtures/office");

const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });
const viewer = (page: Page, name: string) => page.getByRole("region", { name: `File ${name}` });
/** Closes a file: the chat it lay over is there again. */
const close = (page: Page, name: string) =>
  viewer(page, name).getByRole("button", { name: "Close the file" }).click();

/** Attaches files to the box that `from` holds, until each is up. */
async function attach(
  from: Page | Locator,
  ...files: readonly (readonly [string, string | Buffer])[]
) {
  await from.getByLabel("Files to attach").setInputFiles(
    files.map(([name, content]) => ({
      name,
      mimeType: "application/octet-stream",
      buffer: Buffer.from(content),
    })),
  );
  const held = from.getByRole("list", { name: "Attachments" }).getByRole("listitem");
  for (const [name] of files)
    await expect(held.filter({ hasText: name })).toContainText(/\d B|KB/, { timeout: 30_000 });
}

/** A Word file, a table and a PDF. */
const three = async () =>
  [
    ["letter.docx", "a letter"],
    ["rows.csv", "name,left\nPaper,3\n"],
    ["report.pdf", await readFile(join(STAND_INS, "program/pages.pdf"))],
  ] as const;

/** Opens each of the three from its chip in `chips`, to look at only. */
async function openThree(page: Page, chips: Locator): Promise<void> {
  await chips.getByRole("button", { name: "Open rows.csv" }).click();
  const table = viewer(page, "rows.csv");
  await expect(table.getByRole("cell", { name: "Paper" })).toBeVisible({ timeout: 30_000 });
  await table.getByRole("button", { name: "Source" }).click();
  await expect(table.locator(".cm-content")).toContainText("Paper,3");
  await expect(table.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(table.locator(".cm-content")).toHaveAttribute("contenteditable", "false");
  await close(page, "rows.csv");
  for (const name of ["letter.docx", "report.pdf"]) {
    await chips.getByRole("button", { name: `Open ${name}` }).click();
    const first = viewer(page, name).getByRole("img", { name: "Page 1 of 2" });
    await expect(first.locator("canvas")).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => inked(first)).toBe(true);
    await close(page, name);
  }
}

/** A press on a message's file opens it in the app's viewer, wherever its chip stands. */
realTest.describe("the files of messages", () => {
  realTest.setTimeout(240_000);
  realTest.use({
    serverEnv: {
      PATH: `${STAND_INS}:${process.env.PATH}`,
      OMP_APP_OFFICE: join(STAND_INS, "program/soffice"),
    },
  });

  realTest(
    "a Word file, a table and a PDF open from the message box and from the sent message, to look at and to download",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await attach(page, ...(await three()));
      const attached = page.getByRole("list", { name: "Attachments" });
      await attached.getByRole("button", { name: "Open rows.csv" }).click();
      const table = viewer(page, "rows.csv");
      await expect(table.getByRole("cell", { name: "Paper" })).toBeVisible();
      await close(page, "rows.csv");

      await box(page).fill("hello");
      await box(page).press("Enter");
      const sent = transcript(page).getByRole("list", { name: "Attached files" });
      await expect(sent).toBeVisible({ timeout: 60_000 });
      await openThree(page, sent);
      await sent.getByRole("button", { name: "Open letter.docx" }).click();
      const saved = page.waitForEvent("download");
      await viewer(page, "letter.docx").getByRole("button", { name: "Download" }).click();
      const file = await saved;
      expect(file.suggestedFilename()).toBe("letter.docx");
      expect(await readFile(await file.path(), "utf8")).toBe("a letter");
      await close(page, "letter.docx");

      // It comes back with the page, still to look at only.
      await sent.getByRole("button", { name: "Open rows.csv" }).click();
      await expect(table).toBeVisible();
      await page.reload();
      await expect(table).toContainText("Paper", { timeout: 60_000 });
      await expect(table.getByRole("button", { name: "Edit" })).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a file of a message that waits in the queue opens, and one it links to; a file that is gone says so",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).fill("slow_tool 20");
      await box(page).press("Enter");
      await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible({
        timeout: 60_000,
      });
      await attach(
        page,
        ["plan.md", "# The plan\n\nSee [the list](list.txt)."],
        ["list.txt", "milk"],
      );
      await box(page).fill("read them");
      await box(page).press("Control+Enter");
      const queued = page.getByRole("list", { name: "Queued messages" });
      await expect(queued).toContainText("read them", { timeout: 30_000 });
      await queued.getByRole("button", { name: "Open plan.md" }).click();
      const plan = viewer(page, "plan.md");
      await expect(plan.getByRole("heading", { name: "The plan" })).toBeVisible();
      await expect(plan.getByRole("button", { name: "Edit" })).toHaveCount(0);
      await plan.getByRole("link", { name: "the list" }).click();
      await expect(viewer(page, "list.txt")).toContainText("milk");
      await expect(viewer(page, "list.txt").getByRole("button", { name: "Edit" })).toHaveCount(0);
      await close(page, "list.txt");

      // Taken out of the box, a file leaves the chat's folder: what shows it says so, on the way forward to it.
      await attach(page, ["gone.txt", "soon gone"]);
      const attached = page.getByRole("list", { name: "Attachments" });
      await attached.getByRole("button", { name: "Open gone.txt" }).click();
      await expect(viewer(page, "gone.txt")).toContainText("soon gone");
      await close(page, "gone.txt");
      await attached.getByRole("button", { name: "Remove gone.txt" }).click();
      await page.goForward();
      await expect(viewer(page, "gone.txt").getByRole("alert")).toHaveText("Deleted on disk.");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest("a thread's files open from its timeline as a chat's do", async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    await box(page).fill(
      'call_tool thread_open {"title":"Papers","kind":"task","text":"Send them."}',
    );
    await box(page).press("Enter");
    await expect(transcript(page).getByText(/tool said: Opened thread/)).toBeVisible({
      timeout: 90_000,
    });
    await page
      .getByRole("navigation", { name: "Side panel" })
      .getByRole("button", { name: /^Workbench/ })
      .click();
    await page.getByRole("button", { name: /^Papers/ }).click();
    const thread = page.getByRole("region", { name: "Thread: Papers" });
    await attach(thread, ...(await three()));
    await thread.getByRole("button", { name: "Send", exact: true }).click();
    const timeline = thread.getByRole("list", { name: "Timeline" });
    await openThree(page, timeline.getByRole("list", { name: "Attached files" }));
    expect(realApp.problems).toEqual([]);
  });

  realTest(
    "on a phone a file fills the screen, and Chat goes back",
    async ({ realApp, browser }) => {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
      });
      const page = await realApp.open({ path: "/", context });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await attach(page, ...(await three()));
      const chip = page
        .getByRole("list", { name: "Attachments" })
        .getByRole("button", { name: "Open rows.csv" });
      expect((await chip.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await box(page).fill("hello");
      await page.getByRole("button", { name: "Send" }).tap();
      const sent = transcript(page).getByRole("list", { name: "Attached files" });
      await sent.getByRole("button", { name: "Open letter.docx" }).tap({ timeout: 60_000 });
      const screen = page.getByRole("dialog", { name: "letter.docx" });
      await expect(screen.getByRole("img", { name: "Page 1 of 2" }).locator("canvas")).toBeVisible({
        timeout: 30_000,
      });
      expect(await screen.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
      await screen.getByRole("button", { name: "Chat" }).tap();
      await expect(screen).toHaveCount(0);
      await expect(sent).toBeVisible();
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );
});
