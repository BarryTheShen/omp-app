import { copyFile, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { zipOf } from "../../../packages/server/test/fixtures/zip";
import { openFiles, row } from "./files-panel";
import { APP_ROOT, expect, realTest } from "./real-omp";
import { inked } from "./v2-pdf-checks";

/** Programs that stand in for LibreOffice and bubblewrap, which a test's computer need not have. */
const STAND_INS = resolve(APP_ROOT, "packages/server/test/fixtures/office");

/** A PNG of one pixel. */
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** Files the Files panel shows in a way of their own: Office files as pages, tables, notebooks, and what is inside archives. */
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
      const making = page.getByText("Converting to pages…");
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
              if (document.body.innerText.includes("Converting to pages…")) making = true;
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
    "a workbook shows one sheet at a time in its own size, by the names in the row above",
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
      const sheet = (number: number) => page.getByRole("img", { name: `Page ${number} of 3` });
      const widthOf = async (number: number) => (await sheet(number).boundingBox())?.width ?? 0;
      await expect(sheet(1)).toBeVisible();
      await expect(sheet(2)).toHaveCount(0);
      await sheets.getByRole("tab", { name: "Numbers" }).click();
      await expect(chosen).toHaveText("Numbers");
      await expect.poll(() => inked(sheet(3))).toBe(true);
      await expect(sheet(1)).toHaveCount(0);

      // 400 points are 533 pixels: more than the panel has, so it scrolls sideways until it is made to fit.
      expect(Math.round(await widthOf(3))).toBe(533);
      await page.getByRole("button", { name: "Fit to width (now 100%)" }).click();
      const panel = (await viewer(page, "table.xlsx").boundingBox())?.width ?? 0;
      await expect.poll(() => widthOf(3)).toBeLessThan(panel);
      expect(await widthOf(3)).toBeGreaterThan(panel - 40);

      // The long sheet is drawn in pieces, each as it comes into view: its square is at its foot.
      await sheets.getByRole("tab", { name: "数据" }).click();
      const long = sheet(2);
      await expect(long).toBeVisible();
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
    },
  );

  realTest(
    "says in words why a file has no pages, with Download beside it, and does not try again by itself",
    async ({ realApp }) => {
      await writeFile(join(realApp.folder, "broken.pptx"), "broken");
      let asked = 0;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target) => {
          target.on("websocket", (socket) =>
            socket.on("framesent", ({ payload }) => {
              if (String(payload).includes('"method":"pages"')) asked += 1;
            }),
          );
        },
      });
      await openFiles(page);
      await row(page, "broken.pptx").click();
      const why = viewer(page, "broken.pptx").getByRole("alert");
      await expect(why).toContainText(
        "LibreOffice could not open this file. The file may be damaged or protected by a password.",
        { timeout: 30_000 },
      );
      await page.waitForTimeout(2_000);
      expect(asked).toBe(1);
      const saved = page.waitForEvent("download");
      await why.getByRole("button", { name: "Download" }).click();
      expect((await saved).suggestedFilename()).toBe("broken.pptx");
    },
  );

  realTest(
    "a CSV file is a table that a press on a column sorts, with only the rows in view in the page; its source is kept as the choice",
    async ({ realApp }) => {
      const rows = Array.from({ length: 6_000 }, (_, at) => `"Row ${at}, here",${6_000 - at},x`);
      await writeFile(join(realApp.folder, "rows.csv"), ["name,left,note", ...rows].join("\r\n"));
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "rows.csv").click();
      const table = page.getByRole("region", { name: "rows.csv as a table" });
      const line = (at: number) => table.locator(`tr[aria-rowindex="${at}"]`).getByRole("cell");
      await expect(line(2).nth(0)).toHaveText("Row 0, here", { timeout: 30_000 });
      await expect(viewer(page, "rows.csv")).toContainText(
        "Showing the first 5,000 of 6,000 rows.",
      );
      expect(await table.locator("tr").count()).toBeLessThan(80);

      const left = table.getByRole("columnheader", { name: "left" });
      await left.getByRole("button").click();
      await expect(left).toHaveAttribute("aria-sort", "ascending");
      await expect(line(2).nth(1)).toHaveText("1001");
      // Far down, the header stays in view.
      await table.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
      await expect(line(5_001).nth(1)).toHaveText("6000");
      await expect(left).toBeInViewport();
      await left.getByRole("button").click();
      await expect(left).toHaveAttribute("aria-sort", "descending");
      await expect(line(2).nth(1)).toHaveText("6000");
      await left.getByRole("button").click();
      await expect(left).toHaveAttribute("aria-sort", "none");

      await viewer(page, "rows.csv").getByRole("button", { name: "Source" }).click();
      await expect(page.locator(".cm-content")).toContainText('"Row 0, here",6000,x');
      await page.reload();
      await row(page, "rows.csv").click();
      await expect(page.locator(".cm-content")).toContainText('"Row 0, here",6000,x', {
        timeout: 30_000,
      });
      await viewer(page, "rows.csv").getByRole("button", { name: "Table" }).click();
      await expect(line(2).nth(0)).toHaveText("Row 0, here");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a table from a Chinese Windows, or in UTF-16, reads right, and is shown only; one in neither is a plain file",
    async ({ realApp }) => {
      const cities = [
        ...[0xb3, 0xc7, 0xca, 0xd0, 0x2c, 0x6e, 0x0a], // 城市,n
        ...[0xc9, 0xcf, 0xba, 0xa3, 0x2c, 0x35, 0x0a], // 上海,5
      ];
      await writeFile(join(realApp.folder, "cities.csv"), Buffer.from(cities));
      await writeFile(join(realApp.folder, "wide.tsv"), "\ufeffname\tleft\nПример\t7\n", "utf16le");
      await writeFile(join(realApp.folder, "west.csv"), "caf\u00e9,3\n", "latin1");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      for (const [name, encoding, first, source] of [
        ["cities.csv", "GB18030", "上海", "上海,5"],
        ["wide.tsv", "UTF-16", "Пример", "Пример"],
      ] as const) {
        await row(page, name).click();
        const shown = viewer(page, name);
        await expect(shown.getByRole("cell", { name: first, exact: true })).toBeVisible({
          timeout: 30_000,
        });
        await expect(shown.getByRole("status")).toContainText(
          `This file is encoded in ${encoding}`,
        );
        await shown.getByRole("button", { name: "Source" }).click();
        await expect(shown.locator(".cm-content")).toContainText(source);
        await expect(shown.locator(".cm-content")).toHaveAttribute("contenteditable", "false");
        await expect(shown.getByRole("button", { name: "Edit" })).toHaveCount(0);
      }
      const saved = page.waitForEvent("download");
      await viewer(page, "wide.tsv").getByRole("button", { name: "Download" }).click();
      expect(await readFile(await (await saved).path(), "utf16le")).toContain("Пример\t7");
      await row(page, "west.csv").click();
      await expect(viewer(page, "west.csv")).toContainText("7 B");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a notebook shows its cells with what they gave under them, and runs nothing",
    async ({ realApp }) => {
      let reached = 0;
      const outside = createServer((_, answer) => {
        reached += 1;
        answer.end();
      });
      await new Promise<void>((up) => outside.listen(0, "127.0.0.1", up));
      const address = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`;
      const ran = `fetch("${address}/ran"); document.body.append("it ran")`;
      const cells = [
        { cell_type: "markdown", source: ["# Weather\n", "The *data*."] },
        {
          cell_type: "code",
          execution_count: 7,
          source: "print(2)",
          outputs: [
            { output_type: "stream", name: "stdout", text: ["two\n"] },
            {
              output_type: "execute_result",
              data: {
                "text/html": `<table><tr><td>cell of a table</td></tr></table><img src="${address}/a.png" onerror='${ran}'><script>${ran}</script>`,
              },
            },
            { output_type: "display_data", data: { "image/png": PIXEL } },
            { output_type: "error", traceback: ["\u001b[31mValueError\u001b[0m: no"] },
          ],
        },
      ];
      await writeFile(
        join(realApp.folder, "weather.ipynb"),
        JSON.stringify({ nbformat: 4, metadata: { language_info: { name: "python" } }, cells }),
      );
      await writeFile(join(realApp.folder, "broken.ipynb"), "{");
      // The browser says of each picture and program that it held back.
      realApp.allowProblem(/Content Security Policy/);
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "weather.ipynb").click();
      const notebook = page.getByRole("region", { name: "weather.ipynb as a notebook" });
      await expect(notebook.getByRole("heading", { name: "Weather" })).toBeVisible({
        timeout: 30_000,
      });
      await expect(notebook).toContainText("[7]");
      await expect(notebook.locator("code .hljs-built_in")).toHaveText("print");
      await expect(notebook.getByText("two", { exact: true })).toBeVisible();
      const frame = notebook.frameLocator("iframe[title='Output']");
      await expect(frame.getByRole("cell", { name: "cell of a table" })).toBeVisible();
      await expect(notebook.getByRole("img", { name: "Output" })).toHaveJSProperty(
        "naturalWidth",
        1,
      );
      await expect(notebook.getByText("ValueError: no")).toBeVisible();
      await page.waitForTimeout(1_000);
      await expect(frame.locator("body")).not.toContainText("it ran");
      expect(reached).toBe(0);
      outside.close();

      await viewer(page, "weather.ipynb").getByRole("button", { name: "Source" }).click();
      await expect(page.locator(".cm-content")).toContainText('"nbformat":4');
      await row(page, "broken.ipynb").click();
      await expect(viewer(page, "broken.ipynb").getByRole("alert")).toContainText(
        "Could not read this notebook.",
      );
    },
  );

  realTest(
    "an archive lists what is inside, its folders closed; a damaged one says so",
    async ({ realApp }) => {
      const files = Array.from({ length: 2_000 }, (_, at) => [`app/many/f${at}.txt`, "x"] as const);
      await writeFile(
        join(realApp.folder, "app.zip"),
        zipOf([["app/read me.md", "hello"], ["app/../../out.txt", "x"], ...files]),
      );
      await writeFile(join(realApp.folder, "cut.tar.gz"), "no archive");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "app.zip").click();
      const inside = page.getByRole("list", { name: "Contents of app.zip" });
      // The one folder that holds everything is open.
      await expect(inside.getByRole("listitem")).toHaveText(
        [/^app/, /^\.\./, /^many2\.0 KB/, /^read me\.md5 B/],
        {
          timeout: 30_000,
        },
      );
      await expect(viewer(page, "app.zip")).toContainText("2,002 files, 2.0 KB unpacked.");
      await inside.getByRole("button", { name: "many" }).click();
      await expect(inside.getByText("f0.txt")).toBeVisible();
      expect(await inside.getByRole("listitem").count()).toBeLessThan(80);
      await inside.getByRole("button", { name: "many" }).click();
      await expect(inside.getByText("f0.txt")).toHaveCount(0);

      await row(page, "cut.tar.gz").click();
      await expect(viewer(page, "cut.tar.gz").getByRole("alert")).toContainText(
        "Could not list the contents. The archive is damaged or incomplete.",
      );
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a phone camera's picture (HEIC) is drawn, by itself and in a text, and Download gives the file",
    async ({ realApp }) => {
      const heic = join(import.meta.dirname, "quarters.heic");
      await copyFile(heic, join(realApp.folder, "photo.heic"));
      await writeFile(join(realApp.folder, "torn.heic"), "no picture");
      await writeFile(join(realApp.folder, "notes.md"), "Seen today:\n\n![A photo](photo.heic)\n");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      /** The colour in the middle of each of its quarters. */
      const quarters = (picture: Locator) =>
        picture.evaluate((image: HTMLImageElement) => {
          const canvas = document.createElement("canvas");
          const [width, height] = [image.naturalWidth, image.naturalHeight];
          Object.assign(canvas, { width, height });
          const pen = canvas.getContext("2d");
          pen?.drawImage(image, 0, 0);
          return [0.25, 0.75].flatMap((down) =>
            [0.25, 0.75].map((across) => {
              const { data } = pen?.getImageData(width * across, height * down, 1, 1) ?? {};
              return [...(data ?? [])].slice(0, 3);
            }),
          );
        });
      const near = (read: number[][]) =>
        [
          [200, 30, 30],
          [30, 160, 60],
          [40, 70, 200],
          [230, 190, 40],
        ].every((colour, at) =>
          colour.every((one, of) => Math.abs(one - (read[at]?.[of] ?? 0)) < 8),
        );

      await row(page, "photo.heic").click();
      const picture = viewer(page, "photo.heic").getByRole("img", { name: "photo.heic" });
      await expect(picture).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => near(await quarters(picture))).toBe(true);
      const saved = page.waitForEvent("download");
      await viewer(page, "photo.heic").getByRole("button", { name: "Download" }).click();
      expect(await readFile(await (await saved).path())).toEqual(await readFile(heic));

      await row(page, "notes.md").click();
      const inText = viewer(page, "notes.md").getByRole("img", { name: "A photo" });
      await expect(inText).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => near(await quarters(inText))).toBe(true);

      await row(page, "torn.heic").click();
      await expect(viewer(page, "torn.heic").getByRole("status")).toContainText(
        "Could not display this image.",
      );
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest("JSON folds by the arrow beside its line, and opens again", async ({ realApp }) => {
    await writeFile(
      join(realApp.folder, "data.json"),
      '{\n  "first": {\n    "inner": "inner words"\n  },\n  "second": 2\n}\n',
    );
    const page = await realApp.open({ path: "/" });
    await openFiles(page);
    await row(page, "data.json").click();
    const text = viewer(page, "data.json").locator(".cm-content");
    await expect(text).toContainText("inner words");
    // The first arrow is the whole file's.
    await viewer(page, "data.json").locator("[title='Fold line']:visible").nth(1).click();
    await expect(text).not.toContainText("inner words");
    await expect(text).toContainText('"second"');
    await viewer(page, "data.json").locator("[title='Unfold line']:visible").click();
    await expect(text).toContainText("inner words");
    expect(realApp.problems).toEqual([]);
  });

  realTest.describe("where LibreOffice is not installed", () => {
    realTest.use({ serverEnv: { OMP_APP_OFFICE: join(STAND_INS, "nowhere/soffice") } });

    realTest("a Word file says so", async ({ realApp }) => {
      await writeFile(join(realApp.folder, "letter.odt"), "a letter");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "letter.odt").click();
      const why = viewer(page, "letter.odt").getByRole("alert");
      await expect(why).toContainText(
        "Files of this type are shown with LibreOffice, which is not installed on the server.",
      );
      await expect(why.getByRole("button", { name: "Download" })).toBeVisible();
    });
  });
});
