import { expect, setDefaultTimeout, test } from "bun:test";
import { isLeft, nameIn, problem, renamed, SHORT, texts, written } from "../scripts/rename";
import { type Brand, brand } from "../src/brand";
import { APP_RELEASES } from "../src/ports/A0/app";
import { shownTexts } from "./shown-texts";

/** A name nothing here has, with all that one may have in it. */
const MADE_UP: Brand = {
  name: "Tea-house 2",
  short: "Tea",
  command: "teahouse",
  repository: "https://github.com/somebody/teahouse",
};

// The whole tree is read: seconds here, more on a busy machine.
setDefaultTimeout(60_000);

const files = await Array.fromAsync(texts());
const textOf = (file: string): string => files.find(([path]) => path === file)?.[1] ?? "";
const held = await written();

test("the files hold the name brand.ts says", () => {
  // A change of the brand is followed by a run of `scripts/rename.ts`.
  const { before, ...now } = held;
  expect(now).toEqual(brand);
  expect(before).not.toContain(brand.name);
  const missing = Object.entries(SHORT).flatMap(([file, places]) => {
    const text = textOf(file);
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
    const now = renamed(file, text, held, MADE_UP);
    if (now !== text) written++;
    if (!isLeft(file)) expect([file, now.match(nameIn(brand.name))]).toEqual([file, null]);
    if (oneLine(renamed(file, now, { ...MADE_UP, before: [] }, brand)) !== oneLine(text))
      expect(file).toBe("as it was");
  }
  expect(written).toBeGreaterThan(60);
});

test("a rename touches nothing but the name", () => {
  const once = (text: string) => renamed("docs/new.md", text, held, MADE_UP);
  // Other words that begin with its letters, and a name that was the app's before a rename.
  expect(once(`What ${brand.name}lies to a chat`)).toBe(`What ${brand.name}lies to a chat`);
  const later = { ...brand, name: "Tea room", before: [brand.name] };
  expect(renamed("docs/new.md", `Open ${brand.name}.`, later, later)).toBe("Open Tea room.");
  // A name that grew by a word is written once, however often the script runs.
  const longer = { ...brand, name: `${brand.name} 2` };
  const grown = renamed("docs/new.md", `Open ${brand.name}.`, { ...brand, before: [] }, longer);
  expect(grown).toBe(`Open ${brand.name} 2.`);
  const again = { ...longer, before: [brand.name] };
  expect(renamed("docs/new.md", grown, again, longer)).toBe(grown);
  // Installed apps go on asking where they always have.
  const update = "apps/desktop/src-tauri/src/update.rs";
  expect(textOf(update)).toContain(`const RELEASES: &str = "${APP_RELEASES}";`);
  expect(renamed(update, textOf(update), held, MADE_UP)).toContain(APP_RELEASES);
});

test("a name that a kind of file would read otherwise is refused before any is written", () => {
  expect([problem(brand), problem(MADE_UP)]).toEqual([null, null]);
  for (const name of ["Ann's Tea", "Tea & Co", 'The "Q"', "Tea $house", "Tea ", "<Tea>", ""])
    expect([name, problem({ ...brand, name })]).not.toEqual([name, null]);
  expect(problem({ ...brand, command: "Tea house" })).not.toBeNull();
  expect(problem({ ...brand, repository: "https://example.com/tea" })).not.toBeNull();
});

/** Not read: tests, what a script makes from the web's texts, and others' code. */
const PASSED_OVER =
  /\/(Tests|tests?|test-fixtures)\/|^apps\/qt\/(tools\/|qml\/(vendor\/|(tours|appsections)\.mjs$))/;

/** What a person sees of a file that is no TypeScript: its texts, without comments. Docs are read as they are. */
function shown(file: string, text: string): readonly string[] {
  const kind = file.slice(file.lastIndexOf(".") + 1);
  if (PASSED_OVER.test(file)) return [];
  if (["rs", "swift", "rb", "js", "qml", "mjs", "cpp", "h"].includes(kind))
    return (
      text
        .replace(/^\s*\/\/[^\n]*|\/\*.*?\*\/|^#\[cfg\(test\)\]\nmod .*?^\}/gms, "")
        .match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? []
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
  // A browser's relay extension is omp's, as are the group of its tabs and the command that sets it up.
  "extension of omp 19.0 or older",
  "browser of omp 19.1 or later is linked through omp's own helper",
  'grouped as \\"omp\\"',
  "omp browser-relay install",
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
  // (In the new desktop app a word by itself is a key: where it is shown, it is `OMP`.)
  const key = file.startsWith("apps/qt/") ? /^"omp:?"$/ : /^$/;
  return shown(file, left)
    .filter((line) => ALONE.test(line) && !key.test(line))
    .map((line) => `${file}: ${line.trim()}`);
}

/**
 * `omp-app` with what it is called with: there it is the command. A word that is a noun as well ("omp-app devices") counts
 * only with what the command takes after it, or nothing.
 */
const CALLED =
  /omp-app (?=(?:debug-report|device-ssh|pair|relay|scan|seal|tui)\b|agent wake\b|(?:browser|devices|logs|maintenance|secret|thread|watch)(?:$|[,.)]| (?:[<[{-]|(?:add|hold|list|open|pause|release|remove|resume|status|stop)\b)))/g;

/** Where it is the command by itself, the package, the service or what a program looks for. */
const NO_NAME: Readonly<Record<string, readonly string[]>> = {
  "apps/native/modules/glance/ios/GlanceKit/Sources/GlanceKit/ServerClient.swift": [
    '"omp-app, omp-app.device.',
  ],
  "apps/ui/src/App.tsx": ["the link omp-app printed"],
  "apps/ui/src/ConnectionBanner.tsx": ["the link omp-app printed", "Run omp-app again"],
  "apps/ui/src/secrets/SavedSecrets.tsx": ["with omp-app secret in a terminal"],
  // Settings is searched by these words: who knows only the command finds its version, too.
  "apps/ui/src/settings/appSections.ts": ["omp-app release"],
  "docs/troubleshooting.md": [
    "the link omp-app printed",
    "systemctl --user start omp-app",
    "or omp-app)",
  ],
  "packaging/build-deb.sh": ["Run omp-app: it starts"],
  "packages/server/scripts/omp-app.ts": [
    "omp-app: {}",
    "omp-app devices lists them",
    "systemctl --user start omp-app",
    "or omp-app)",
    "Run omp-app on this computer",
  ],
  "apps/qt/qml/SavedSecrets.qml": ["omp-app secret in a terminal"],
  "apps/qt/qml/connection.mjs": ["the link omp-app printed"],
  "packages/server/src/agents/issues.ts": ["<!-- omp-app -->"],
  "packages/server/src/launcher/launcher.ts": [
    "omp-app: an unexpected error",
    "omp-app thread takes --step",
    "(omp-app runs as well)",
  ],
  "packages/server/src/ports/A0/app-updates.ts": [
    "the omp-app service",
    "the installed omp-app package",
  ],
};

/** "omp-app" as a word of a sentence: no part of a path, a storage key or a longer name. */
const HYPHENED = /(?<![\w@/.\-$=])omp-app(?![\w/]|:\S|-\w|\.\w)/gi;
/** The app's name and those before it, in whatever letters ("Omp App" is it as well, written wrong); no part of a path. */
const NAMED = new RegExp(
  `(?<![\\w@/.\\-$=])(?:${[held.name, ...held.before].map((name) => nameIn(name).source).join("|")})(?![\\w/]|\\.\\w)`,
  "giu",
);
const HOLDS_IT = new RegExp(`${NAMED.source}|omp-app(?!/)`, "iu");

/** TypeScript whose texts a person reads: neither tests, nor what only runs while the app is built or tested. */
const READ =
  /^(apps|packages)\/(?!.*(\.test\.tsx?$|\.gen\.ts$|\/(tests?|e2e|testing|bad-lines|fixtures|libs)\/|native\/scripts\/|server\/scripts\/(build|smoke)|server\/vendor\/|contracts\/src\/brand\.ts)).*\.tsx?$/;

/**
 * What a person reads of a file. A doc says "omp-app" in code, where it is the command or a path. What's new is history:
 * its summaries (`summary`) name the app as it was called that day.
 */
function read(file: string, text: string): readonly string[] {
  if (READ.test(file))
    // (Reading all of them takes a minute: only those that hold it.)
    return HOLDS_IT.test(text)
      ? shownTexts(file, text)
          .filter(({ field }) => field !== "summary" || !file.endsWith("/tours.ts"))
          .map((shown) => shown.text)
      : [];
  if (/\/release-notes\.sh$|^(?!.*\/vendor\/).*\.md$/.test(file))
    return text.replace(/^ *```.*?^ *```|`[^`\n]*`/gms, "").split(/\n\s*\n/);
  const lines = text.split("\n");
  if (/maestro\/.*\.yaml$/.test(file))
    return lines.filter((line) => !line.trimStart().startsWith("#"));
  if (file.startsWith(".github/workflows/"))
    return lines.filter((line) => line.includes("--title"));
  // (Of a script that makes a package: what its description says.)
  if (file.endsWith(".sh")) return lines.filter((line) => /^(Description:| \S)/.test(line));
  return shown(file, text).filter(
    (line) => !/^\s*(?:Exec=|Icon=|"publisher":)|^["']omp-app["']$/.test(line),
  );
}

/**
 * Where a text has the name as it should not stand: as the command is written, in other letters or as it was called before,
 * after an article (another name may not take it), or, in TypeScript, written out where `brand` has it.
 */
function misnamed(file: string, text: string): readonly string[] {
  return read(file, text).flatMap((words) => {
    const left = (NO_NAME[file] ?? [])
      .reduce((now, known) => now.replaceAll(known, ""), words)
      .replace(CALLED, "")
      .replace(/^Description=|\[omp-app\](?!\()/g, "");
    const wrong = [...left.matchAll(NAMED)].filter(
      ({ 0: name, index }) =>
        READ.test(file) ||
        name.replace(/\s+/g, " ") !== brand.name ||
        /\b(?:an?|the)\s+$/i.test(left.slice(0, index)),
    );
    return [...left.matchAll(HYPHENED), ...wrong].map(
      ({ index }) => `${file}: …${left.slice(Math.max(0, index - 50), index + 50)}…`,
    );
  });
}

test("the app's name is written as a name, and taken from brand.ts where TypeScript shows it", () => {
  expect(files.flatMap(([file, text]) => misnamed(file, text))).toEqual([]);
  const stale = Object.entries(NO_NAME).flatMap(([file, known]) => {
    const texts = read(file, textOf(file));
    return known.filter((words) => !texts.some((text) => text.includes(words)));
  });
  expect(stale).toEqual([]);
});

test("the check for the name finds what it has to, and lets pass what is none", () => {
  const { name } = brand;
  const code = (text: string) => misnamed("apps/ui/src/new.tsx", text).length;
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a template as the code has it.
  expect(code("const said = `omp-app ${version} is out.`;")).toBe(1);
  expect(code("const said = <p>omp-app {version} is out.</p>;")).toBe(1);
  expect(code('const said = "This chat runs in omp-app.";')).toBe(1);
  expect(code('const said = "omp-app: open the side panel";')).toBe(1);
  expect(code('const said = "Turn on omp-app agent access";')).toBe(1);
  expect(code('const said = "The omp-app devices you paired";')).toBe(1);
  expect(code("const said = <b>omp-app</b>;")).toBe(1);
  expect(code('const said = <Section title={old ? "omp-app" : other} />;')).toBe(1);
  expect(code('const said = <View accessibilityLabel="omp-app" />;')).toBe(1);
  expect(code(`const said = "In ${name} on the new device";`)).toBe(1);
  expect(code(`const said = { title: "${name}" };`)).toBe(1);
  expect(code(`const said = "${name.toUpperCase()} is out";`)).toBe(1);
  expect(code(`// ${name}\nconst done = "Run omp-app pair, then open omp-app/docs.";`)).toBe(0);
  expect(code('const done = "omp-app devices, or omp-app devices remove <device>";')).toBe(0);
  expect(code(`const done = "What ${name}lies to a chat";`)).toBe(0);
  const build = (text: string) => misnamed("apps/zen/scripts/build.ts", text).length;
  expect(build(`const made = { default_title: "${name}: open the side panel" };`)).toBe(1);
  const tours = (text: string) => misnamed("apps/ui/src/tour/tours.ts", text).length;
  expect(tours(`const tour = { steps: [{ text: "Match ${name} here" }] };`)).toBe(1);
  expect(tours(`const entry = { summary: "Match ${name} is new." };`)).toBe(0);
  const doc = (text: string) => misnamed("docs/new.md", text).length;
  expect(doc("Settings → App → omp-app")).toBe(1);
  expect(doc(`Inside an ${name.replace(" ", "\n")} chat`)).toBe(1);
  expect(doc(`Run \`omp-app\`, and ${name} opens:\n\`\`\`sh\nomp-app\n\`\`\`\n`)).toBe(0);
  expect(misnamed("apps/ui/public/new.js", 'const title = "omp-app is back";')).toHaveLength(1);
  expect(misnamed("packaging/new.service", "Description=omp-app agent access")).toHaveLength(1);
});

test('every "omp" a person sees is the app\'s short name, on the list, or omp itself', () => {
  expect(files.flatMap(([file, text]) => unlisted(file, text))).toEqual([]);
  // What it has to find.
  expect(unlisted("apps/desktop/ui/new.html", "<!-- omp -->\n<p>Ask omp</p>")).toHaveLength(1);
  expect(
    unlisted("apps/desktop/src-tauri/src/new.rs", '// omp\nlet said = "omp waits";'),
  ).toHaveLength(1);
  expect(unlisted("apps/ui/index.html", "<title>omp</title><p>omp</p>")).toHaveLength(1);
  expect(unlisted("apps/qt/qml/New.qml", 'text: "Ask omp"; kind: "omp"')).toHaveLength(1);
  expect(unlisted("apps/qt/core/src/new.rs", 'let said = "omp waits";')).toHaveLength(1);
});

/** Whose texts must not call a chat "omp": the apps', and those of the server's parts that run every harness's program. */
const OF_ANY_CHAT = /^(?:apps\/(?!qt\/)|packages\/server\/src\/(?:process|chat-program|harness)\/)/;

/** Where "omp" is written out for good. */
const OMPS_OWN: Readonly<Record<string, readonly RegExp[]>> = {
  // The id of its part of Settings, what is kept under it, and a word it is found by.
  "apps/native/src/settings/appParts.ts": [/^omp$/],
  "apps/native/src/settings/app/OmpPart.tsx": [/^omp$/],
  "apps/native/src/goTo.ts": [/^options preferences omp$/],
  // The group omp's extension puts its tabs in, and a command of omp's own.
  "apps/ui/src/panels/browser/BrowserPanel.tsx": [
    /grouped as "omp"/,
    /^omp browser-relay install$/,
  ],
  // What a widget's script calls.
  "packages/server/src/chat-program/access-note.ts": [/Its kit `omp`/],
  "packages/server/src/harness/omp.ts": [/^omp$/],
};

/** The tour that comes with an update of omp, as the job that updates it writes it. */
const UPDATE_TOUR = /^const OMP_[\d_]+_TOUR: Tour = \{.*?^\};/gms;

/**
 * The texts that say "omp" though a chat is meant: another program may run it. An app's text about omp itself takes its
 * name from `OMP` (`apps/ui/src/ompName.ts`). What's new is history. (The new desktop app has no TypeScript of its own.)
 */
function saysOmp(file: string, text: string): readonly string[] {
  if (!READ.test(file) || !OF_ANY_CHAT.test(file)) return [];
  const code = text.replace(UPDATE_TOUR, "");
  // (Most files name it in their comments alone, and reading all takes long.)
  if (!ALONE.test(code.replace(/^\s*(?:\/\/|\/?\*).*$/gm, ""))) return [];
  return shownTexts(file, code, true)
    .filter(({ field }) => field !== "summary" || !file.endsWith("/tours.ts"))
    .map((shown) => (OMPS_OWN[file] ?? []).reduce((now, own) => now.replace(own, ""), shown.text))
    .filter((words) => ALONE.test(words))
    .map((words) => `${file}: ${words}`);
}

test("the texts speak of the chat, and of omp only where it is meant itself", () => {
  expect(files.flatMap(([file, text]) => saysOmp(file, text))).toEqual([]);
  const stale = Object.entries(OMPS_OWN).flatMap(([file, own]) => {
    const texts = shownTexts(file, textOf(file), true).map((shown) => shown.text);
    return own.filter((words) => !texts.some((text) => words.test(text))).map(String);
  });
  expect(stale).toEqual([]);
  // What it has to find, and what it has to let pass.
  const found = (code: string, file = "apps/ui/src/new.tsx") => saysOmp(file, code).length;
  expect(found('const said = "Ask omp";')).toBe(1);
  expect(found("const said = <p>omp works</p>;")).toBe(1);
  expect(found('const said = { title: "omp" };')).toBe(1);
  expect(found('notify("omp", { body: "Done" });')).toBe(1);
  expect(found('const said = <p>{late ? "omp" : name}</p>;')).toBe(1);
  expect(found('const said = "Ask " + "omp";')).toBe(1);
  expect(found('const said = "Failed to start omp";', "packages/server/src/process/new.ts")).toBe(
    1,
  );
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a template as the code has it.
  expect(found("const said = `omp ${version} is ready`;")).toBe(1);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a template as the code has it.
  expect(found('// Ask omp\nconst said = `${OMP} is ready`; const of = "omp";')).toBe(0);
  const tours = "apps/ui/src/tour/tours.ts";
  const tour = (name: string) =>
    `const ${name}: Tour = {\n  title: "omp",\n  steps: [{ text: "Your chats run on omp." }],\n};\n`;
  expect(found(tour("OMP_ASKS_TOUR"), tours)).toBe(2);
  expect(found(tour("OMP_20_1_0_TOUR"), tours)).toBe(0);
  expect(found('const entry = { summary: "omp asks." };', tours)).toBe(0);
});
