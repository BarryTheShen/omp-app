import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Page } from "@playwright/test";
import { openFiles, row } from "./files-panel";
import { APP_ROOT, expect, realTest } from "./real-omp";
import { inked } from "./v2-pdf-checks";

/** Programs that stand in for LibreOffice and bubblewrap, which a test's computer need not have. */
const STAND_INS = resolve(APP_ROOT, "packages/server/test/fixtures/office");

/** Files the Files panel shows in a way of their own: Office files as pages. */
realTest.describe("new UI: previews in the Files panel", () => {
  realTest.setTimeout(240_000);
  realTest.use({
    serverEnv: {
      PATH: `${STAND_INS}:${process.env.PATH}`,
      OMP_APP_OFFICE: join(STAND_INS, "program/soffice"),
    },
  });

  const viewer = (page: Page, name: string) => page.getByRole("region", { name: `File ${name}` });

  realTest(
    "a Word file opens as pages: it says that it makes them, and the next time they are there at once",
    async ({ realApp }) => {
      await writeFile(join(realApp.folder, "letter.docx"), "slow");
      await writeFile(join(realApp.folder, "notes.txt"), "notes\n");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "letter.docx").click();
      const making = page.getByText("Making pages of it…");
      await expect(making).toBeVisible();
      const first = page.getByRole("img", { name: "Page 1 of 2" });
      await expect(first.locator("canvas")).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => inked(first)).toBe(true);
      await expect(making).toHaveCount(0);
      // Only a workbook has sheets.
      await expect(page.getByRole("tablist", { name: "Sheets" })).toHaveCount(0);

      // Download gives the file itself, not the PDF.
      const saved = page.waitForEvent("download");
      await viewer(page, "letter.docx").getByRole("button", { name: "Download" }).click();
      const file = await saved;
      expect(file.suggestedFilename()).toBe("letter.docx");
      expect(await readFile(await file.path(), "utf8")).toBe("slow");

      await row(page, "notes.txt").click();
      await expect(viewer(page, "notes.txt")).toBeVisible();
      const said = page.evaluate(
        () =>
          new Promise<boolean>((done) => {
            let making = false;
            const seen = new MutationObserver(() => {
              if (document.body.innerText.includes("Making pages of it…")) making = true;
              if (document.querySelector("[data-page='1'] canvas") === null) return;
              seen.disconnect();
              done(making);
            });
            seen.observe(document.body, { childList: true, subtree: true });
          }),
      );
      await row(page, "letter.docx").click();
      expect(await said).toBe(false);
    },
  );

  realTest(
    "a workbook shows its sheets by name: a press goes to one, and the one in view is marked",
    async ({ realApp }) => {
      await writeFile(join(realApp.folder, "table.xlsx"), "sheets");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "table.xlsx").click();
      const sheets = page.getByRole("tablist", { name: "Sheets" });
      await expect(sheets.getByRole("tab")).toHaveText(["Summary", "数据", "Numbers"], {
        timeout: 30_000,
      });
      const chosen = sheets.getByRole("tab", { selected: true });
      await expect(chosen).toHaveText("Summary");
      await sheets.getByRole("tab", { name: "Numbers" }).click();
      const last = page.getByRole("img", { name: "Page 3 of 3" });
      await expect(last).toBeInViewport({ ratio: 0.5 });
      await expect.poll(() => inked(last)).toBe(true);
      await expect(chosen).toHaveText("Numbers");

      // The long sheet is drawn in pieces, each as it comes into view: its square is at its foot.
      await sheets.getByRole("tab", { name: "数据" }).click();
      await expect(chosen).toHaveText("数据");
      const long = page.getByRole("img", { name: "Page 2 of 3" });
      await long.evaluate((slot) => slot.scrollIntoView({ block: "end" }));
      await expect(long.locator("canvas").last()).toBeInViewport();
      await expect
        .poll(() =>
          long.evaluate((slot) =>
            [...slot.querySelectorAll("canvas")].some((canvas) => {
              const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height);
              return data?.data.some((value, at) => at % 4 === 0 && value < 64) ?? false;
            }),
          ),
        )
        .toBe(true);
      await long.evaluate((slot) => {
        let at = slot.parentElement;
        while (at !== null && getComputedStyle(at).overflowY !== "auto") at = at.parentElement;
        at?.scrollTo({ top: 0 });
      });
      await expect(chosen).toHaveText("Summary");
    },
  );

  realTest(
    "says in words why a file has no pages, with Download beside it, and does not try again by itself",
    async ({ realApp }) => {
      await writeFile(join(realApp.folder, "broken.pptx"), "broken");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "broken.pptx").click();
      const why = viewer(page, "broken.pptx").getByRole("alert");
      await expect(why).toContainText(
        "LibreOffice could not read this file: it may be damaged, or have a password.",
        { timeout: 30_000 },
      );
      await page.waitForTimeout(2_000);
      expect(realApp.log().match(/workspace_files\.pages"/g)).toHaveLength(1);
      const saved = page.waitForEvent("download");
      await why.getByRole("button", { name: "Download" }).click();
      expect((await saved).suggestedFilename()).toBe("broken.pptx");
    },
  );

  realTest.describe("where LibreOffice is not installed", () => {
    realTest.use({ serverEnv: { OMP_APP_OFFICE: join(STAND_INS, "nowhere/soffice") } });

    realTest("a Word file says so", async ({ realApp }) => {
      await writeFile(join(realApp.folder, "letter.odt"), "a letter");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "letter.odt").click();
      const why = viewer(page, "letter.odt").getByRole("alert");
      await expect(why).toContainText(
        "Word, PowerPoint and Excel files are shown with LibreOffice, which is not installed on the app's computer.",
      );
      await expect(why.getByRole("button", { name: "Download" })).toBeVisible();
    });
  });
});
