import { expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Desktop, Item, Which } from "./desktop";
import { until } from "./server";
import { world } from "./world";

/** A Markdown so long that its later parts come after it is shown, a link at its top to a heading in one of them. */
function guide(): string {
  const words = (from: number): string =>
    Array.from(
      { length: 120 },
      (_, at) => `Paragraph ${from + at}: ${"words to read ".repeat(20)}`,
    ).join("\n\n");
  return `[${"Go to the far part. ".repeat(12)}](#the-far-part)\n\n${words(1)}\n\n## The far part\n\n${words(121)}\n`;
}

const source = (lines: number): string =>
  Array.from(
    { length: lines },
    (_, at) => `const word${at} = picture(${at}, "words"); // ${at}\n`,
  ).join("");

/** The Files panel and its viewer, as the web's `v2-files.spec.ts` checks them. */
const check = world({
  size: [1600, 900],
  server: {
    files: {
      "README.md": "# Read me\n\nWords to read.\n\n- [ ] a task\n",
      "docs/plan.md": "# Plan\n\nThe first step.\n",
      "src/main.ts": "export const answer = 42;\n",
      "long.txt": `${Array.from({ length: 4_000 }, (_, at) => `line ${at + 1}`).join("\n")}\n`,
      "drop.txt": "to be dropped\n",
      "rows.txt": Array.from({ length: 3_000 }, (_, at) => `row ${at}\n`).join(""),
      "guide.md": guide(),
      "source.ts": source(3_000),
      "typed.ts": source(5_000),
      "rows.json": `[\n${Array.from({ length: 6_000 }, (_, id) => `  {\n    "id": ${id},\n    "name": "row ${id}"\n  }`).join(",\n")}\n]\n`,
    },
  },
});

const PANEL: Which = { id: "side-panel" };
const inPanel = async (app: Desktop, which: Which): Promise<Which> => ({
  ...which,
  in: await app.one(PANEL),
});
/** A row of the tree, by its name. */
const file = async (app: Desktop, name: string): Promise<Item> =>
  app.still(await inPanel(app, { name, kind: "Rectangle", at: 0 }));
const menuOf = async (app: Desktop, name: string, says: string): Promise<void> => {
  // Its menu's button shows with the pointer on the row.
  const row = await file(app, name);
  app.move(row.x + 40, row.y + row.h / 2);
  await app.press(await inPanel(app, { name: `More for ${name}` }));
  await app.press({ says, top: true });
};

check(
  "a file opens from its folder, drawn; Edit writes in it, and Ctrl+S saves it",
  async ({ app, server }) => {
    await app.newChat();
    await app.say("hello");
    await app.one({ kind: "Rich", text: "pong" }, 20_000);
    await app.press({ kind: /RailButton|ToolButton/, name: /^Files/, top: true });
    await app.press(await file(app, "docs"));
    await app.press(await file(app, "plan.md"));
    await app.one(await inPanel(app, { text: /The first step\./ }));
    await app.press(await inPanel(app, { says: "Edit", kind: /Button/ }));
    const editor: Which = { name: /^Edit plan\.md/ };
    await until("the editor", async () => (await app.all(editor))[0]?.focus === true);
    app.key("ctrl+End");
    app.type("The second step.");
    app.key("ctrl+s");
    await until("the file", () =>
      readFileSync(join(server.folder, "docs/plan.md"), "utf8").includes("The second step."),
    );
    // Once Save has gone from beside it.
    await app.press(
      await app.still(await inPanel(app, { says: /^(?:Rendered|Done|View)/, at: 0 })),
    );
    await app.one(await inPanel(app, { text: /The second step\./, kind: "Rich" }));
  },
);

check(
  "a change made outside shows by itself; one under what is typed asks",
  async ({ app, server }) => {
    const path = join(server.folder, "docs/plan.md");
    writeFileSync(path, "# Plan\n\nWritten outside.\n");
    await app.one(await inPanel(app, { text: /Written outside\./ }), 20_000);
    // It is still being edited, under what is drawn of it.
    await app.press(await inPanel(app, { says: "Source", kind: /Button/ }));
    await app.press(await inPanel(app, { name: /^Edit plan\.md/ }));
    const editor: Which = { name: /^Edit plan\.md/ };
    await until("the editor", async () => (await app.all(editor))[0]?.focus === true);
    app.key("ctrl+End");
    app.type("Mine.");
    await Bun.sleep(1_500);
    writeFileSync(path, "# Plan\n\nWritten outside again.\n");
    await app.one(
      { text: /^(?:Changed on disk while you were editing|This file changed since)/ },
      20_000,
    );
    await app.press({ says: "Reload", at: -1 });
    await app.one(await inPanel(app, { text: /Written outside again\./ }));
    expect(readFileSync(path, "utf8")).toBe("# Plan\n\nWritten outside again.\n");
    await app.press(await inPanel(app, { name: "Close the file" }));
  },
);

check("a file opened again shows what the folder holds now", async ({ app, server }) => {
  writeFileSync(join(server.folder, "docs/plan.md"), "# Plan\n\nWritten while it was shut.\n");
  await app.press(await file(app, "plan.md"));
  await app.one(await inPanel(app, { text: /Written while it was shut\./ }), 5_000);
  await app.press(await inPanel(app, { name: "Close the file" }));
});

check("a long file opens at once and scrolls to its end", async ({ app }) => {
  const row = await file(app, "long.txt");
  await app.settle();
  await app.stood();
  await app.press(row);
  await app.one(await inPanel(app, { text: /line 1\b/ }), 3_000);
  await app.settle();
  // Its lines were read one by one from a property once, each reading a string anew: a second and more of standing still.
  expect(await app.stood()).toBeLessThan(250);
  const place = await app.one(await inPanel(app, { text: /line 1\b/ }));
  for (let turn = 0; turn < 10; turn += 1) app.wheel(place.seen ?? place, 10);
  await app.settle();
  expect(await app.stood()).toBeLessThan(200);
  await app.press(await inPanel(app, { name: "Close the file" }));
});

check("a link to a heading further down than is drawn yet goes to it", async ({ app }) => {
  await app.press(await file(app, "guide.md"));
  // On its first line: between two lines of a text there is no link.
  const link = await app.still(await inPanel(app, { text: /^Go to the far part\./ }));
  await app.press({ ...link, seen: undefined, h: 20 } as Item);
  const heading = await app.one(await inPanel(app, { text: /^The far part$/ }), 10_000);
  await app.settle();
  const top = await app.one(await inPanel(app, { name: "Close the file" }));
  const there = await app.one(await inPanel(app, { text: /^The far part$/ }));
  expect(heading.text).toBe(there.text);
  expect(there.y - top.y).toBeLessThan(120);
  await app.press(await inPanel(app, { name: "Close the file" }));
});

check(
  "a new file, a new folder and a new name; Delete, and Undo puts it back",
  async ({ app, server }) => {
    await app.press(await inPanel(app, { name: "New file", at: 0 }));
    await until(
      "its name's field",
      async () => (await app.all({ name: "Name" }))[0]?.focus === true,
    );
    app.type("notes.md");
    app.key("Return");
    await file(app, "notes.md");
    await until("the file", () => existsSync(join(server.folder, "notes.md")));
    await menuOf(app, "notes.md", "Rename");
    await until(
      "its name's field",
      async () => (await app.all({ name: "Name" }))[0]?.focus === true,
    );
    app.key("ctrl+a");
    app.type("kept.md");
    app.key("Return");
    await file(app, "kept.md");
    await until(
      "the new name",
      () =>
        existsSync(join(server.folder, "kept.md")) && !existsSync(join(server.folder, "notes.md")),
    );
    await menuOf(app, "drop.txt", "Delete");
    await until("it gone", () => !existsSync(join(server.folder, "drop.txt")));
    await app.press(await inPanel(app, { says: "Undo" }));
    await until("it back", () => existsSync(join(server.folder, "drop.txt")));
    expect(readFileSync(join(server.folder, "drop.txt"), "utf8")).toBe("to be dropped\n");
    await file(app, "drop.txt");
  },
);

check("Mention in chat puts the file into the message", async ({ app }) => {
  await menuOf(app, "README.md", "Mention in chat");
  await until("it in the box", async () => /README\.md/.test((await app.box()).text ?? ""));
  await app.press(await app.box());
  app.key("ctrl+a", "BackSpace");
});

check("what was typed last is there when the panel comes back", async ({ app }) => {
  await app.press(await file(app, "src"));
  await app.press(await file(app, "main.ts"));
  await app.press(await inPanel(app, { says: "Edit", kind: /Button/ }));
  const editors: Which = { name: /^Edit main\.ts/ };
  await until("the editor", async () => (await app.all(editors))[0]?.focus === true);
  app.key("ctrl+End");
  app.type("// typed last");
  await until("the words", async () => /typed last/.test((await app.all(editors))[0]?.text ?? ""));
  app.key("ctrl+alt+b");
  await app.gone(editors);
  app.key("ctrl+alt+b");
  await until("them again", async () => /typed last/.test((await app.all(editors))[0]?.text ?? ""));
});

check("a long source is there to edit at once, and in another theme", async ({ app }) => {
  await app.press(await file(app, "source.ts"));
  await app.one(await inPanel(app, { text: /word0/ }));
  const edit = await app.pause(async () => {
    await app.press(await inPanel(app, { name: "Edit" }));
    await until(
      "the editor",
      async () => (await app.all({ name: "Edit source.ts" }))[0]?.focus === true,
    );
  });
  app.type("// mine ");
  const theme = await app.pause(() => app.press({ name: "Light" }));
  await app.one({ name: "Edit source.ts", text: /^\/\/ mine const word0/ });
  const back = await app.pause(() => app.press({ name: "Dark" }));
  // It asks first: something was typed.
  await app.press(await inPanel(app, { name: "Close the file" }));
  const close = await app.pause(async () => {
    await app.press({ says: "Close it", top: true });
    await app.gone(await inPanel(app, { name: "Edit source.ts" }));
  });
  console.log(`a source of 3,000 lines | edit ${edit} theme ${theme} and ${back} close ${close}`);
  // Seconds, when each line's colour laid the whole text out again.
  expect(Math.max(edit, theme, back, close)).toBeLessThan(1_000);
});

check(
  "a long source comes in by parts, and what is typed meanwhile loses nothing",
  async ({ app, server }) => {
    const path = join(server.folder, "typed.ts");
    const before = readFileSync(path, "utf8");
    const saved = async (words: string): Promise<void> => {
      app.key("ctrl+s");
      await until("the file saved", async () => readFileSync(path, "utf8") !== before);
      expect(readFileSync(path, "utf8") === words).toBe(true);
    };
    await app.press(await file(app, "typed.ts"));
    await app.one(await inPanel(app, { text: /word0/ }));
    const edit: Which = { name: "Edit typed.ts" };
    await app.press(await inPanel(app, { name: "Edit" }));
    app.type("// mine ");
    await saved(`// mine ${before}`);
    // Undo takes back what was typed, never a part of the file.
    // The cursor is where it was before the save.
    await app.settle();
    app.type("abc");
    await app.one({ ...edit, text: /^\/\/ mine abcconst word0/ });
    for (let turn = 0; turn < 8; turn += 1) app.key("ctrl+z");
    await until("undone", async () => !(await app.one(edit)).text?.includes("abc"));
    await app.settle();
    app.key("ctrl+End");
    app.type("// the end");
    await app.settle();
    app.key("ctrl+s");
    await until("the end saved", async () => readFileSync(path, "utf8").endsWith("// the end"));
    expect(readFileSync(path, "utf8").split("\n").length).toBe(before.split("\n").length);
  },
);

check(
  "a file of 24,000 short lines comes in whole, and can be written in meanwhile",
  async ({ app, server }) => {
    const path = join(server.folder, "rows.json");
    const before = readFileSync(path, "utf8");
    await app.press(await file(app, "rows.json"));
    // It opens as its folds.
    await app.press(await inPanel(app, { text: "Source", kind: "PanelButton" }));
    await app.one(await inPanel(app, { text: /"id": 0/ }));
    const edit: Which = { name: "Edit rows.json" };
    const ms = await app.pause(async () => {
      await app.press(await inPanel(app, { name: "Edit" }));
      await until("the editor", async () => (await app.all(edit))[0]?.focus === true);
      // Undone at once too, though it was typed before all of the file was in.
      app.type("abc");
      for (let turn = 0; turn < 4; turn += 1) app.key("ctrl+z");
      app.type(" ");
      await until(
        "all of it",
        async () =>
          (await app.one(edit)).text?.trimEnd().endsWith('"name": "row 5999"\n  }\n]') === true,
        20_000,
      );
    });
    // Drawn anew with each part, it was not whole after a minute, and the window stood for seconds.
    console.log(`24,000 short lines | still ${ms}`);
    expect(ms).toBeLessThan(1_000);
    app.key("ctrl+s");
    await until("it saved", () => readFileSync(path, "utf8") === ` ${before}`);
  },
);

check("the view goes along with the cursor in the editor", async ({ app }) => {
  await app.press(await file(app, "rows.txt"));
  await app.one(await inPanel(app, { text: /row 0/ }));
  const edit: Which = { name: "Edit rows.txt" };
  await app.press(await inPanel(app, { name: "Edit" }));
  await until("all of it", async () => (await app.one(edit)).text?.includes("row 2999") === true);
  await app.settle();
  /** The line in the middle of the view, by where a press there puts what is typed; the cursor is on it from then on. */
  const middle = async (): Promise<number> => {
    await app.settle(500);
    await app.press(await app.one(edit));
    app.type("@@");
    const lines = async (): Promise<string[]> => ((await app.one(edit)).text ?? "").split("\n");
    const at = await until("the mark", async () => {
      const found = (await lines()).findIndex((line) => line.includes("@@"));
      return found === -1 ? undefined : { found };
    });
    app.key("BackSpace", "BackSpace");
    await until("no mark", async () => !(await lines()).some((line) => line.includes("@@")));
    return at.found;
  };
  const half = await middle();
  app.key("ctrl+End");
  expect(await middle()).toBeGreaterThan(2_990 - 2 * half);
  // The numbers beside the lines go along.
  await app.one(await inPanel(app, { text: /\n2999\n3000\n3001$/ }));
  // Scrolled away the view stays, until the next key.
  const box = await app.one(edit);
  app.wheel(box.seen ?? box, -20);
  await app.settle();
  const away = await middle();
  expect(away).toBeLessThan(2_990 - 2 * half);
  app.key("ctrl+Home");
  expect(await middle()).toBeLessThan(half + 3);
  await app.one(await inPanel(app, { text: /^1\n2\n3\n/ }));
  app.key(...Array.from({ length: 5 * half }, () => "Down"));
  expect(await middle()).toBeGreaterThan(2 * half);
  const typed = await middle();
  app.key(...Array.from({ length: 4 * half }, () => "Return"));
  expect(await middle()).toBeGreaterThan(typed + half);
  app.key(...Array.from({ length: 6 * half }, () => "Up"));
  expect(await middle()).toBeLessThan(typed);

  // A long line that is not broken: sideways too.
  await app.press(await inPanel(app, { name: "Wrap" }));
  await app.press(await app.one(edit));
  app.key("ctrl+Home");
  app.type("x".repeat(200));
  await app.settle(500);
  const { seen, ...line } = await app.one(edit);
  await app.press({ ...line, ...seen, h: 20 });
  app.type("@@");
  await until("the mark", async () => ((await app.one(edit)).text ?? "").indexOf("@@") > 150);
  // Broken again, it stands at the left edge again.
  await app.press(await inPanel(app, { name: "Wrap" }));
  await app.settle(500);
  const broken = await app.one(edit);
  expect(broken.x).toBeGreaterThanOrEqual((await app.one({ name: "Resize the side panel" })).x);
});

check("a file closed while it is still coming into the editor", async ({ app }) => {
  // The colours of a line that had gone meanwhile were asked for: the app ended, about once in ten of these.
  for (let turn = 0; turn < 30; turn += 1) {
    await app.press(await file(app, "rows.json"));
    await app.press(await app.still(await inPanel(app, { name: "Edit" })));
    await Bun.sleep(100 + turn * 40);
    await app.press(await inPanel(app, { name: "Close the file" }));
  }
  expect(app.ended).toBeUndefined();
});

/** ImageMagick's `convert`, which the test's image has for the app's pictures. */
const convert = (...args: string[]): string => {
  const { status, stdout, stderr } = spawnSync("convert", args, { encoding: "utf8" });
  if (status !== 0) throw new Error(`convert: ${stderr}`);
  return stdout.trim();
};

check(
  "a reply's pictures of the chat's folder show in it, and one from elsewhere is never asked for",
  async ({ app, server }) => {
    const shots = join(server.folder, "shots");
    mkdirSync(shots, { recursive: true });
    convert("-size", "120x80", "xc:#e04020", join(shots, "small.png"));
    convert("-size", "1600x1200", "xc:#2060e0", join(shots, "larger.png"));
    let asked = 0;
    const elsewhere = Bun.serve({
      port: 0,
      fetch: () => {
        asked += 1;
        return new Response("no");
      },
    });
    /** The colour in the middle of what is on screen at `at`. */
    const colour = (at: Item, name: string): string => {
      const file = app.picture(name);
      return convert(
        file,
        "-format",
        `%[hex:p{${Math.round((at.x + at.w / 2) * app.scale)},${Math.round((at.y + at.h / 2) * app.scale)}}]`,
        "info:",
      ).slice(0, 6);
    };
    const small: Which = { id: "picture-box", name: "A small picture" };
    const larger: Which = { id: "picture-box", name: "A larger picture" };
    try {
      await app.newChat();
      await app.say(`picture_probe http://127.0.0.1:${elsewhere.port}/map.png?key=1`);
      await app.one({ text: /Image: A map/ }, 20_000);
      await until("both", async () => (await app.one(larger)).h === 400);
      expect(await app.still(small)).toMatchObject({ w: 120, h: 80 });
      expect(await app.still(larger)).toMatchObject({ w: 533, h: 400 });
      const is = async (which: Which, name: string, expected: string): Promise<void> => {
        await until(`${name} in its colour`, async () => {
          await app.settle();
          return colour(await app.one(which), name) === expected;
        });
      };
      await is(small, "picture-small", "E04020");
      await is(larger, "picture-larger", "2060E0");

      // After a start both have their room from the first, and what changed meanwhile is asked about.
      await app.quit();
      convert("-size", "60x40", "xc:#20c040", join(shots, "small.png"));
      rmSync(join(shots, "larger.png"));
      await app.start({ settled: false });
      const rooms = new Set<number>();
      await until("why one is gone", async () => {
        for (const box of await app.all({ id: "picture-box" })) rooms.add(box.h);
        return (
          (
            await app.all({
              text: `A larger picture\nshots/larger.png is not in ${server.folder}.`,
            })
          ).length > 0
        );
      });
      await until("the new one", async () => (await app.one(small)).w === 60);
      await is(small, "picture-changed", "20C040");
      expect([...rooms].filter((height) => ![400, 80, 40].includes(height))).toEqual([]);

      await app.press(small);
      await app.one({ text: "small.png", in: await app.one(PANEL) });
      expect(asked).toBe(0);
    } finally {
      elsewhere.stop(true);
    }
  },
);
