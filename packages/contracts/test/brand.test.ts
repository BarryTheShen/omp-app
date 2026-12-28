import { expect, test } from "bun:test";
import { isLeft, nameIn, renamed, SHORT, texts, written } from "../scripts/rename";
import { type Brand, brand } from "../src/brand";
import { shownTexts } from "./shown-texts";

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

/** What `omp-app` is called with: before one of these words it is the command. */
const CALLED =
  /omp-app (?=(?:agent|browser|debug-report|device-ssh|devices|guide|logs|maintenance|pair|relay|scan|seal|secret|thread|tui|watch)\b)/g;

/** Where it is the command by itself, the package, the service or what a program looks for. */
const NO_NAME: Readonly<Record<string, readonly string[]>> = {
  "apps/native/modules/glance/ios/GlanceKit/Sources/GlanceKit/ServerClient.swift": [
    '"omp-app, omp-app.device.',
  ],
  "apps/ui/src/App.tsx": ["the link omp-app printed"],
  "apps/ui/src/ConnectionBanner.tsx": ["the link omp-app printed", "Run omp-app again"],
  // Settings is searched by these words: who knows only the command finds its version, too.
  "apps/ui/src/settings/appSections.ts": ["omp-app release"],
  "docs/troubleshooting.md": [
    "the link omp-app printed",
    "systemctl --user start omp-app",
    "or omp-app)",
  ],
  "packaging/release-notes.sh": ["systemctl --user start omp-app"],
  "packages/server/scripts/omp-app.ts": [
    "systemctl --user start omp-app",
    "or omp-app)",
    "Run omp-app on this computer",
  ],
  "packages/server/src/agents/issues.ts": ["<!-- omp-app -->"],
  "packages/server/src/launcher/launcher.ts": ["(omp-app runs as well)"],
  "packages/server/src/ports/A0/app-updates.ts": [
    "the omp-app service",
    "the installed omp-app package",
  ],
};

/** "omp-app" as a word of a sentence: no part of a path, a link or a longer name, nor the log's mark `[omp-app]`. */
const HYPHENED = /(?<![\w@/.\-$=[])omp-app(?![\w/:]|-\w|\.\w)/i;

/** TypeScript whose texts a person reads: neither tests, nor what only runs while the app is built or tested. */
const READ =
  /^(apps|packages)\/(?!.*(\.test\.tsx?$|\.gen\.ts$|\/(test|e2e|testing|bad-lines|fixtures|libs)\/|\/scripts\/(build|sim-check|smoke)|\/server\/vendor\/|contracts\/src\/brand\.ts)).*\.tsx?$/;

/**
 * What a person reads of a file. A doc says "omp-app" in code, where it is the command or a path. What's new is history:
 * its summaries (`summary`) name the app as it was called that day.
 */
function read(file: string, text: string): readonly string[] {
  if (READ.test(file))
    // (Reading all of them takes a minute: only those that hold it.)
    return /omp[ -]app(?!\/)/i.test(text)
      ? shownTexts(file, text)
          .filter(({ field }) => field !== "summary" || !file.endsWith("/tours.ts"))
          .map((shown) => shown.text)
      : [];
  if (file.endsWith(".md") && !file.includes("/vendor/"))
    return text.replace(/^ *```.*?^ *```|`[^`\n]*`/gms, "").split("\n");
  if (/maestro\/.*\.yaml$/.test(file))
    return text.split("\n").filter((line) => !line.trimStart().startsWith("#"));
  const lines = shown(file, text);
  // (Of a script that makes a package: what its description says.)
  if (file.endsWith(".sh")) return lines.filter((line) => /^(Description:| \S)/.test(line));
  return lines.filter((line) => !/^\s*(?:Exec=|Icon=|"publisher":)|^["']omp-app["']$/.test(line));
}

/** The texts with the app's name written as the command is, or, in TypeScript, written out where `brand` has it. */
function misnamed(file: string, text: string): readonly string[] {
  return read(file, text)
    .filter((words) => {
      const left = (NO_NAME[file] ?? []).reduce((now, known) => now.replaceAll(known, ""), words);
      return (
        HYPHENED.test(left.replace(CALLED, "").replace(/^Description=/, "")) ||
        (READ.test(file) && nameIn(brand.name).test(left))
      );
    })
    .map((words) => `${file}: ${words.trim()}`);
}

test("the app's name is written as a name, and taken from brand.ts where TypeScript shows it", () => {
  expect(files.flatMap(([file, text]) => misnamed(file, text))).toEqual([]);
  const stale = Object.entries(NO_NAME).flatMap(([file, known]) => {
    const text = files.find(([path]) => path === file)?.[1] ?? "";
    return known.filter((words) => !text.includes(words)).map((words) => `${file}: ${words}`);
  });
  expect(stale).toEqual([]);
  // What it has to find, and what it has to let pass.
  const found = (code: string) => misnamed("apps/ui/src/new.tsx", code).length;
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a template as the code has it.
  expect(found("const said = `omp-app ${version} is out.`;")).toBe(1);
  expect(found("const said = <p>omp-app {version} is out.</p>;")).toBe(1);
  expect(found('const said = "This chat runs in omp-app.";')).toBe(1);
  expect(found('const said = "In omp app on the new device";')).toBe(1);
  expect(found('const said = { title: "omp app" };')).toBe(1);
  expect(found("const said = <b>omp-app</b>;")).toBe(1);
  const tours = (code: string) => misnamed("apps/ui/src/tour/tours.ts", code).length;
  expect(tours('const tour = { steps: [{ text: "Match omp app here" }] };')).toBe(1);
  expect(tours('const entry = { summary: "Match omp app is new." };')).toBe(0);
  expect(found('// omp app\nconst done = "Run omp-app pair, then open omp-app/docs.";')).toBe(0);
  expect(misnamed("docs/new.md", "Settings → App → omp-app")).toHaveLength(1);
  expect(misnamed("docs/new.md", "Run `omp-app`:\n```sh\nomp-app\n```\n")).toEqual([]);
  expect(misnamed("packaging/new.service", "Description=omp-app agents")).toHaveLength(1);
});

test('every "omp" a person sees is the app\'s short name, on the list, or omp itself', () => {
  expect(files.flatMap(([file, text]) => unlisted(file, text))).toEqual([]);
  // What it has to find.
  expect(unlisted("apps/desktop/ui/new.html", "<!-- omp -->\n<p>Ask omp</p>")).toHaveLength(1);
  expect(
    unlisted("apps/desktop/src-tauri/src/new.rs", '// omp\nlet said = "omp waits";'),
  ).toHaveLength(1);
  expect(unlisted("apps/ui/index.html", "<title>omp</title><p>omp</p>")).toHaveLength(1);
});
