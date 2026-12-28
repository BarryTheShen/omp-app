import { expect, test } from "bun:test";
import { isLeft, nameIn, renamed, SHORT, texts, written } from "../scripts/rename";
import { type Brand, brand } from "../src/brand";

/** A name nothing here has, of two words, with a character a pattern would read otherwise. */
const MADE_UP: Brand = {
  name: "Tea $house",
  short: "Tea",
  command: "teahouse",
  repository: "https://example.com/teahouse",
};

const files = await Array.fromAsync(texts());

test("the files hold the name brand.ts says", async () => {
  // A change of the brand is followed by a run of `scripts/rename.ts`.
  expect(await written()).toEqual(brand);
  const missing = Object.entries(SHORT).flatMap(([file, places]) => {
    const text = files.find(([path]) => path === file)?.[1] ?? "";
    return places
      .map((words) => words.replace("{}", brand.short))
      .filter((words) => !text.includes(words))
      .map((words) => `${file}: ${words}`);
  });
  expect(missing).toEqual([]);
});

test("a rename leaves no file with the old name, and one back leaves each as it was", () => {
  const oneLine = (text: string) => text.replace(nameIn(brand.name), brand.name);
  let written = 0;
  for (const [file, text] of files) {
    const now = renamed(file, text, brand, MADE_UP);
    if (now !== text) written++;
    if (!isLeft(file)) expect([file, now.match(nameIn(brand.name))]).toEqual([file, null]);
    if (oneLine(renamed(file, now, MADE_UP, brand)) !== oneLine(text))
      expect(file).toBe("as it was");
  }
  expect(written).toBeGreaterThan(60);
});

/** What a person sees of a file that is no TypeScript: its texts, without comments. Docs are read as they are. */
function shown(file: string, text: string): readonly string[] {
  const kind = file.slice(file.lastIndexOf(".") + 1);
  if (/\/(Tests|test)\//.test(file)) return [];
  if (["rs", "swift", "rb"].includes(kind))
    return (
      text.replace(/^\s*\/\/.*$/gm, "").match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g) ?? []
    );
  if (["html", "policy", "svg", "webmanifest"].includes(kind))
    return text.replace(/<!--.*?-->|<(script|style)>.*?<\/\1>/gs, "").split("\n");
  if (
    ["service", "slice", "desktop", "hbs", "toml"].includes(kind) ||
    /\/build-[a-z-]+\.sh$/.test(file)
  )
    return text.split("\n").filter((line) => !line.startsWith("#"));
  return /(^|\/)(manifest|app|tauri\.conf|vscode\/package)\.json$/.test(file)
    ? text.split("\n")
    : [];
}

/** "omp" by itself: no part of a longer name, a path or a link. */
const ALONE = /(?<![\w@/.\-~$])omp(?![\w\-/]|\.[a-z]|:\/\/|:[a-z])/i;

/** Where it is the program behind the chats, or read by a machine. */
const ABOUT_OMP = [
  "the omp coding agent",
  "the omp release",
  "the omp it runs",
  "omp's own command line",
  "omp's own terminal app",
  "while omp sets itself up",
  // What the launchers' search finds the app by, also after a rename.
  "Keywords=omp;",
  // A name in the phone's own log.
  "omp watch request",
];

/** The shown texts that say "omp" and are neither the app's name, nor a listed place of its short one, nor about omp. */
function unlisted(file: string, text: string): readonly string[] {
  const places = (SHORT[file] ?? []).map((words) => words.replace("{}", brand.short));
  const left = [...places, ...ABOUT_OMP].reduce(
    (now, words) => now.replaceAll(words, ""),
    text.replace(nameIn(brand.name), ""),
  );
  return shown(file, left)
    .filter((line) => ALONE.test(line))
    .map((line) => `${file}: ${line.trim()}`);
}

test('every "omp" a person sees is the app\'s short name, on the list, or omp itself', () => {
  expect(files.flatMap(([file, text]) => unlisted(file, text))).toEqual([]);
  // What it has to find.
  expect(unlisted("apps/desktop/ui/new.html", "<!-- omp -->\n<p>Ask omp</p>")).toHaveLength(1);
  expect(
    unlisted("apps/desktop/src-tauri/src/new.rs", '// omp\nlet said = "omp waits";'),
  ).toHaveLength(1);
  expect(unlisted("apps/ui/index.html", "<title>omp</title><p>omp</p>")).toHaveLength(1);
});
