import { expect } from "bun:test";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Desktop, type Item, STILL_MS, type Which } from "./desktop";
import { serverHas } from "./server";
import { world } from "./world";

/** The programs that stand in for LibreOffice and bubblewrap; a server without the call has no use for them. */
const OFFICE = process.env.OMP_TEST_OFFICE ?? "";
const made = (kind: string): string => join(import.meta.dir, "../qml", kind);

/** Files the viewer shows in a way of their own, as the web's `v2-files-previews.spec.ts` checks them. */
const check = world({
  size: [1600, 900],
  server: {
    files: {
      "letter.docx": "slow",
      "table.xlsx": "sheets",
      "broken.pptx": "broken",
      "notes.txt": "notes\n",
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
  // Under the words, beside Download; the viewer's head has it for every file.
  const ways = (text: string) => inPanel(app, { text, kind: "PanelButton" });
  expect(await app.all(await ways("Open with the system's app"))).toHaveLength(2);
  expect(await app.all(await ways("Download"))).toHaveLength(1);
});
