import { expect } from "bun:test";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zipOf } from "../../../../packages/server/test/fixtures/zip";
import { type Desktop, type Item, STILL_MS, type Which } from "./desktop";
import { serverHas, until } from "./server";
import { world } from "./world";

/** The programs that stand in for LibreOffice and bubblewrap; a server without the call has no use for them. */
const OFFICE = process.env.OMP_TEST_OFFICE ?? "";
const made = (kind: string): string => join(import.meta.dir, "../qml", kind);

/** A table of 350,000 rows, 18 MB. */
const longTable = (): string => {
  const rows = ["day,region,item,amount"];
  for (let row = 0; row < 350_000; row += 1)
    rows.push(
      `2026-01-${10 + (row % 20)},"North, ${row % 40}",item ${row} of the long table,${row % 977}`,
    );
  return `${rows.join("\n")}\n`;
};
/** JSON of 2 MB less a little: 12,000 objects in a list. */
const longJson = (): string =>
  JSON.stringify(
    Array.from({ length: 12_000 }, (_, id) => ({
      id,
      name: `chat ${id} of the long list`,
      tags: ["a", "b"],
      at: { x: 1.5, y: null },
      words: 'said "so", and more of the same words to make it longer',
    })),
  );
const cell = (kind: string, source: string, outputs: unknown[] = []): unknown => ({
  cell_type: kind,
  source,
  ...(kind === "code" ? { execution_count: 3, outputs } : {}),
});
const NOTEBOOK = JSON.stringify({
  nbformat: 4,
  metadata: { language_info: { name: "python" } },
  cells: [
    cell("markdown", "# Sales by region"),
    cell("code", "print(2)", [{ output_type: "stream", text: "two printed\n" }]),
    cell("code", "frame", [
      {
        output_type: "execute_result",
        data: {
          "text/html": "<table><tr><td>12</td></tr></table><script>document.title = 'ran'</script>",
        },
      },
    ]),
  ],
});

/** Files the viewer shows in a way of their own, as the web's `v2-files-previews.spec.ts` checks them. */
const check = world({
  size: [1600, 900],
  server: {
    files: {
      "letter.docx": "slow",
      "table.xlsx": "sheets",
      "broken.pptx": "broken",
      "notes.txt": "notes\n",
      "people.csv": "Name;Balance\nAnna;1,5\nBob;12\nCarl;7\n",
      "long.csv": longTable(),
      "sales.ipynb": NOTEBOOK,
      "settings.json": '{ "name": "One", "of": [1, {}], "ok": true }',
      "broken.json": '{ "half": [1,\n',
      "long.json": longJson(),
      "torn.heic": "no picture",
    },
    env:
      OFFICE === ""
        ? {}
        : {
            PATH: `${OFFICE}:${process.env.PATH}`,
            OMP_APP_OFFICE: join(OFFICE, "program/soffice"),
          },
    before: async (server) => {
      copyFileSync(join(made("pdfs"), "letters.pdf"), join(server.folder, "paper.pdf"));
      copyFileSync(join(made("media"), "tone.wav"), join(server.folder, "tone.wav"));
      copyFileSync(join(made("media"), "quarters.heic"), join(server.folder, "photo.heic"));
      // "北京,1" as a Chinese Windows writes it.
      writeFileSync(
        join(server.folder, "cities.csv"),
        Buffer.from([0x63, 0x2c, 0x6e, 0x0a, 0xb1, 0xb1, 0xbe, 0xa9, 0x2c, 0x31, 0x0a]),
      );
      writeFileSync(
        join(server.folder, "project.zip"),
        zipOf([
          ["top/inner/deep.txt", "deep"],
          ["top/first.txt", "first"],
        ]),
      );
    },
  },
});
const office: typeof check =
  OFFICE !== "" && serverHas("host.file-pages") ? check : () => undefined;

const inPanel = async (app: Desktop, which: Which): Promise<Which> => ({
  ...which,
  in: await app.one({ id: "side-panel" }),
});
const open = async (app: Desktop, name: string): Promise<void> => {
  await app.press(await app.still(await inPanel(app, { name, kind: "Rectangle", at: 0 })));
};
const MAKING: Which = { text: "Making pages of it…" };
const SHEETS = ["Summary", "数据", "Numbers"];
const chosen = async (app: Desktop): Promise<string | undefined> =>
  (await app.all({ name: /./, kind: "PanelButton" })).find(
    (each: Item) => each.checked === true && SHEETS.includes(each.name ?? ""),
  )?.name;

check("a PDF opens in the Files panel, and the keys go through its pages", async ({ app }) => {
  await app.newChat();
  await app.say("hello");
  await app.one({ kind: "Rich", text: "pong" }, 20_000);
  await app.press({ kind: /RailButton|ToolButton/, name: /^Files/, top: true });
  const still = await app.pause(async () => {
    await open(app, "paper.pdf");
    await app.one(await inPanel(app, { name: "Page 1 of 40" }));
  });
  expect(still).toBeLessThan(STILL_MS);
  await app.press(await inPanel(app, { name: "Page 1 of 40" }));
  app.key("End");
  await app.one(await inPanel(app, { name: "Page 40 of 40" }));
  await app.press(await inPanel(app, { name: "Zoom in" }));
  await app.one(await inPanel(app, { name: /^Fit to width \(now 1\d\d%\)/ }));
});

check("a sound plays and pauses", async ({ app }) => {
  await open(app, "tone.wav");
  await app.press(await inPanel(app, { name: "Play" }));
  await app.press(await inPanel(app, { name: "Pause" }));
  await app.one(await inPanel(app, { name: "Play" }));
});

check(
  "a table's rows are put in a column's order, and its source is a press away",
  async ({ app }) => {
    await open(app, "people.csv");
    const top = async (text: string) => (await app.still(await inPanel(app, { text }))).y;
    const over = (first: string, second: string) =>
      until(`${first} over ${second}`, async () => (await top(first)) < (await top(second)));
    await app.press(await inPanel(app, { name: "Balance" }));
    await over("Carl", "Bob");
    await app.press(await inPanel(app, { name: "Balance" }));
    await over("Bob", "Anna");
    app.picture("previews-table");
    await app.press(await inPanel(app, { text: "Source", kind: "PanelButton" }));
    await app.gone(await inPanel(app, { name: "people.csv as a table" }));
    await app.press(await inPanel(app, { text: "Table", kind: "PanelButton" }));
    await app.one(await inPanel(app, { name: "people.csv as a table" }));
  },
);

check(
  "a table of 350,000 rows opens and moves without the window standing still",
  async ({ app }) => {
    const still = await app.pause(async () => {
      await open(app, "long.csv");
      await app.one(await inPanel(app, { text: /^The first 5.?000 rows\.$/ }), 30_000);
      await app.press(await inPanel(app, { text: "Load all", kind: "PanelButton" }));
      await app.one(await inPanel(app, { text: /^The first 5.?000 of 350.?000 rows\.$/ }), 60_000);
      await app.press(await inPanel(app, { text: "item 1 of the long table" }));
      app.key("End");
      await app.one(await inPanel(app, { text: "item 4999 of the long table" }));
    });
    expect(still).toBeLessThan(STILL_MS);
  },
);

check("JSON folds, and a text that is none is its source", async ({ app }) => {
  await open(app, "settings.json");
  await app.press(await inPanel(app, { name: '"of": [' }));
  await app.one(await inPanel(app, { name: '"of": [ 2 items ],' }));
  app.picture("previews-json");
  await app.press(await inPanel(app, { text: "Source", kind: "PanelButton" }));
  await app.gone(await inPanel(app, { name: "settings.json, folds" }));
  await app.press(await inPanel(app, { text: "Folds", kind: "PanelButton" }));
  await app.one(await inPanel(app, { name: "settings.json, folds" }));
  await open(app, "broken.json");
  await app.one(await inPanel(app, { text: /"half": \[1,/ }));
  expect(
    await app.all(await inPanel(app, { text: /^(?:Folds|Source)$/, kind: "PanelButton" })),
  ).toHaveLength(0);
});

check("2 MB of JSON open and fold without the window standing still", async ({ app }) => {
  const still = await app.pause(async () => {
    await open(app, "long.json");
    await app.press(await inPanel(app, { name: "{ 5 keys },", at: 0 }), { withinMs: 60_000 });
    await app.one(await inPanel(app, { name: '"name": "chat 0 of the long list",' }));
    app.key("Home");
    app.key("Left");
    await app.one(await inPanel(app, { name: /^\[ 12.?000 items \]$/ }));
    app.key("Right");
    await app.one(await inPanel(app, { name: '"name": "chat 0 of the long list",' }));
  });
  expect(still).toBeLessThan(STILL_MS);
});

check(
  "a phone camera's picture (HEIC) is drawn, and one that cannot be says so",
  async ({ app }) => {
    await open(app, "photo.heic");
    await until("the picture", async () => {
      const picture = await app.one(await inPanel(app, { id: "picture" }));
      return picture.h === 120 || undefined;
    });
    app.picture("previews-heic");
    await open(app, "torn.heic");
    await app.one(
      await inPanel(app, {
        text: "This picture can't be drawn here: open it with the system's app.",
      }),
    );
  },
);

check("a table that is not in UTF-8 says so, and is not edited", async ({ app }) => {
  await open(app, "cities.csv");
  await app.one(await inPanel(app, { text: "北京" }));
  await app.one(
    await inPanel(app, {
      text: "This file is in GB18030, not UTF-8: it is shown, but not edited here.",
    }),
  );
  expect(await app.all(await inPanel(app, { text: "Edit", kind: "PanelButton" }))).toHaveLength(0);
});

check("a notebook shows its cells with what they printed and drew", async ({ app }) => {
  await open(app, "sales.ipynb");
  await app.one(await inPanel(app, { text: /Sales by region/ }));
  const printed = await app.one(await inPanel(app, { text: /^two printed/ }));
  // What it drew is under the end of so low a viewer.
  app.wheel(printed, 10);
  await app.one(await inPanel(app, { id: "output-page" }));
  app.picture("previews-notebook");
});

(serverHas("host.file-archives") ? check : () => undefined)(
  "an archive shows its folders and files",
  async ({ app }) => {
    await open(app, "project.zip");
    await app.one(await inPanel(app, { text: "first.txt" }));
    expect(await app.all(await inPanel(app, { text: "deep.txt" }))).toHaveLength(0);
    await app.press(await inPanel(app, { text: "inner" }));
    await app.one(await inPanel(app, { text: "deep.txt" }));
    await app.one(await inPanel(app, { text: "2 files, 9 B unpacked." }));
    app.picture("previews-archive");
  },
);

office(
  "a Word file opens as pages: it says that it makes them, and the next time they are there at once",
  async ({ app }) => {
    await open(app, "letter.docx");
    await app.one(await inPanel(app, MAKING));
    await app.one(await inPanel(app, { name: "Page 1 of 2" }), 30_000);
    await app.gone(await inPanel(app, MAKING));
    expect(await app.all({ name: "Sheets" })).toHaveLength(0);
    await open(app, "notes.txt");
    await app.gone({ name: "Page 1 of 2" });
    await open(app, "letter.docx");
    await app.one(await inPanel(app, { name: "Page 1 of 2" }), 1_500);
    app.picture("previews-letter");
  },
);

office(
  "a workbook shows its sheets by name, and a changed file its new ones",
  async ({ app, server }) => {
    await open(app, "table.xlsx");
    for (const name of SHEETS) await app.one(await inPanel(app, { name }), 30_000);
    expect(await chosen(app)).toBe("Summary");
    await app.press(await inPanel(app, { name: "Numbers" }));
    await app.one(await inPanel(app, { name: "Page 3 of 3" }));
    expect(await chosen(app)).toBe("Numbers");
    app.picture("previews-sheets");
    writeFileSync(join(server.folder, "table.xlsx"), "sheets\nand more\n");
    await app.one(await inPanel(app, { text: "Updated" }), 30_000);
    // The new pages stand over the ones before once they are drawn.
    await app.settle();
    expect(await chosen(app)).toBe("Numbers");
  },
);

office("a file without pages says why, with the other ways to it", async ({ app }) => {
  await open(app, "broken.pptx");
  await app.one(
    await inPanel(app, {
      text: "LibreOffice could not read this file: it may be damaged, or have a password.",
    }),
    30_000,
  );
  // In words under why; the viewer's head has the same two as icons.
  for (const way of ["Open with the system's app", "Download"]) {
    expect(await app.all(await inPanel(app, { text: way, kind: "PanelButton" }))).toHaveLength(1);
    expect(await app.all(await inPanel(app, { name: way, kind: "PanelButton" }))).toHaveLength(2);
  }
});
