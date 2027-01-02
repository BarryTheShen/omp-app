/**
 * The guide (`docs/`) against the app: its links lead somewhere, the names it puts in bold are on the screen, its
 * variables are read and its commands exist. People and chats (`omp-app guide`) go by these pages, and a button that was
 * renamed is found in no other test.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { brand } from "@omp-app/contracts/brand";
import { Glob } from "bun";
import { parseLauncherArgs } from "./launcher";

const ROOT = resolve(import.meta.dir, "../../../..");

const filesOf = (...globs: readonly string[]): readonly string[] =>
  globs
    .flatMap((glob) => [...new Glob(glob).scanSync(ROOT)])
    .map((file) => file.replaceAll(sep, "/"))
    .filter((file) => !/(^|\/)(node_modules|target|dist)\/|\.test\.tsx?$/.test(file));

interface Line {
  /** `docs/using.md:12`, as an editor opens it. */
  readonly at: string;
  readonly text: string;
  /** In a block of code. */
  readonly code: boolean;
}

function linesOf(file: string): readonly Line[] {
  let fence = false;
  return readFileSync(join(ROOT, file), "utf8")
    .split(/\r?\n/)
    .map((text, index) => {
      const mark = /^\s*(```|~~~)/.test(text);
      if (mark) fence = !fence;
      return { at: `${file}:${index + 1}`, text, code: fence || mark };
    });
}

const USER_PAGES = [
  "using",
  "devices",
  "configuration",
  "integrations",
  "agent-access",
  "ios",
  "install",
  "troubleshooting",
].map((name) => `docs/${name}.md`);

const ALL_PAGES = filesOf("docs/*.md", "*.md", "apps/*/README.md", "packages/*/README.md");

/** Each thing found wrong is one line, so a failure lists them all. */
const nothingWrong = (wrong: readonly string[]): void => expect(wrong.join("\n")).toBe("");

/** A heading's `#part`, as GitHub makes it. */
const partOf = (heading: string): string =>
  heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M} _-]/gu, "")
    .replaceAll(" ", "-");

const partsOfPage = new Map<string, ReadonlySet<string>>();
function partsIn(file: string): ReadonlySet<string> {
  const known = partsOfPage.get(file);
  if (known !== undefined) return known;
  const parts = new Set<string>();
  for (const { text, code } of linesOf(file)) {
    const heading = code ? null : /^#{1,6} (.+)$/.exec(text);
    if (heading === null) continue;
    const part = partOf(heading[1] ?? "");
    let name = part;
    for (let more = 1; parts.has(name); more += 1) name = `${part}-${more}`;
    parts.add(name);
  }
  partsOfPage.set(file, parts);
  return parts;
}

/** Bold words that are no text of the web or the iPhone app, by why they are bold all the same. */
const NOT_ON_SCREEN: ReadonlySet<string> = new Set(
  Object.values({
    "a word the guide explains": ["persistent agent", "sub-threads", "amber"],
    "a number or a name stands in it on the screen": [
      "Image 1",
      "Image 2",
      "Saved the secret",
      "Send N answers now",
      "Find in",
      "N questions",
      "Answer N questions",
      "N things for you to do",
      "Match <host>",
      "Go back",
    ],
    "the first words of a longer label": ["Chat with audio", "Transcriptions"],
    "a choice the chat's own tool gives its question": ["Build it", "Change it", "Don't build it"],
    "a setting of omp's": ["Hide Secrets"],
    "a button of the watch app": ["Ask the main chat", "Write in it"],
    "on the screen of another program": [
      "Add to Home Screen",
      "Add Widget",
      "Load unpacked",
      "Trust",
      "SideStore (Stable)",
      "Developer Mode",
      "Turn On",
      "omp app",
      "WatchBridge",
      "Refresh All",
    ],
  }).flat(),
);

/** Quoted labels the app puts together from parts. */
const QUOTED_FROM_PARTS: ReadonlySet<string> = new Set([
  "Message to all…",
  "Reconnecting to the app…",
  "Moving a chat from the app to the terminal…",
  // The iPhone app names the device it runs on.
  "Add iPhone…",
  "Add iPad…",
]);

/** A point of a list that begins with what it is about, not with a name: "**The folder** is the button…". */
const TOPIC =
  /^(?:After|An?|Back|Chrome|Deleting|Every|Firefox|Formulas|From|In|Look at|Menus|On|Settings and|The|To)\b/;

/** The programs a chat can run on, as the apps name them. */
const PROGRAMS = ["omp", "pi"];

/**
 * Every whole text in the sources of the web and the iPhone app: what stands between quotes, and between tags. The app's
 * name and omp's, which the texts take from one place each, stand in them as a person reads them, and a text that names a
 * chat's program is there once for each program.
 */
function textsOnScreen(): ReadonlySet<string> {
  const texts = new Set<string>(PROGRAMS);
  const add = (text: string): void => {
    const words = text
      .replace(/\{" "\}/g, " ")
      .replaceAll("&apos;", "'")
      .replace(/\s+/g, " ")
      .trim();
    texts.add(words);
    for (const program of PROGRAMS) texts.add(words.replace(/\$\{(?:program|name)\}/g, program));
  };
  for (const file of filesOf(
    "apps/ui/src/**/*.{ts,tsx}",
    "apps/native/src/**/*.{ts,tsx}",
    "packages/contracts/src/**/*.ts",
  )) {
    // The web's What's new tells of every update since the first: names of then stand in it.
    if (file === "apps/ui/src/tour/tours.ts") continue;
    const source = readFileSync(join(ROOT, file), "utf8")
      .replace(/^\s*(?:\/\/|\/?\*).*$/gm, "")
      .replace(/\$?\{brand\.(name|short)\}/g, (_, key: "name" | "short") => brand[key])
      .replace(/\$?\{OMP\}/g, "omp");
    for (const [, quoted, template] of source.matchAll(
      /"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g,
    ))
      add(quoted ?? template ?? "");
    if (file.endsWith("x"))
      for (const [, between = ""] of source.matchAll(/[>}]([^<>{}]+)(?=[<{])/g)) add(between);
  }
  return texts;
}

describe("the guide", () => {
  test("every link between the pages leads to a file, and to a part it has", () => {
    const wrong: string[] = [];
    for (const page of ALL_PAGES)
      for (const { at, text, code } of linesOf(page)) {
        if (code) continue;
        const links = text.replace(/`[^`]*`/g, "").matchAll(/\]\(<?([^)\s>]+)>?[^)]*\)/g);
        for (const [, to = ""] of links) {
          if (/^[a-z][a-z+.-]*:/i.test(to)) continue;
          const [path = "", part] = to.split("#");
          const target = path === "" ? page : relative(ROOT, join(ROOT, dirname(page), path));
          const file = target.replaceAll(sep, "/");
          if (!existsSync(join(ROOT, file)))
            wrong.push(`${at} links to ${to}, and there is no ${file}.`);
          else if (part !== undefined && file.endsWith(".md") && !partsIn(file).has(part))
            wrong.push(`${at} links to ${to}, and ${file} has no heading that gives #${part}.`);
        }
      }
    nothingWrong(wrong);
  });

  test("every name in bold in the user's pages is a text of the web or the iPhone app", () => {
    const texts = textsOnScreen();
    const wrong: string[] = [];
    for (const page of USER_PAGES) {
      // The page as one text: a name in bold may go on in the next line.
      const prose = linesOf(page)
        .map(({ text, code }) => (code ? "" : text))
        .join("\n");
      const check = (each: string, index: number): void => {
        // The sign on a button is a picture in the sources: "＋ Tag" is "Tag" there.
        const name = each.replace(/^[^\p{L}\p{N}<]+/u, "");
        if (name === "" || texts.has(name) || NOT_ON_SCREEN.has(name)) return;
        wrong.push(
          `${page}:${prose.slice(0, index).split("\n").length} names “${name}”, which is no text of the web or the iPhone app. Name it as the screen does; what is no name on the screen stands without bold, or in NOT_ON_SCREEN with the reason.`,
        );
      };
      for (const { 1: marked = "", index } of prose.matchAll(/\*\*([^*]+)\*\*/g)) {
        const bold = marked
          .replaceAll("`", "")
          .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
          .replace(/\s+/g, " ");
        const line = prose.slice(prose.lastIndexOf("\n", index) + 1, index);
        const first = /^\s*(?:(?:[-*]|\d+\.) )?$/.test(line);
        // Words that lead into a sentence or a point, and keys, which have a table of their own.
        if (/[.:,?]$/.test(bold) || (first && TOPIC.test(bold)) || /^(?:Ctrl|Alt)\+/.test(bold))
          continue;
        if (NOT_ON_SCREEN.has(bold)) continue;
        for (const name of bold.split(/ (?:→|\/) /)) check(name, index);
      }
      // A label with an ellipsis is quoted in many places; one that gives an example has a space before it.
      for (const { 1: label = "", index } of prose.matchAll(/"([A-Z][^"<\d\n]*\p{L}…)"/gu))
        if (!QUOTED_FROM_PARTS.has(label)) check(label, index);
    }
    nothingWrong(wrong);
  });

  test("every part of Settings → App that a page names is one there", () => {
    const titles = [
      "apps/ui/src/settings/appSections.ts",
      "apps/native/src/settings/phoneSections.ts",
    ].flatMap((file) =>
      [...readFileSync(join(ROOT, file), "utf8").matchAll(/^\s*(?:\{.*)?title: "([^"]+)"/gm)].map(
        ({ 1: title = "" }) => title,
      ),
    );
    expect(titles).toContain("Devices");
    // Headings the search has under another name, or not at all.
    titles.push("Set up", "Agents");
    const wrong: string[] = [];
    for (const page of ALL_PAGES)
      for (const { at, text } of linesOf(page))
        for (const { 1: rest = "" } of text.matchAll(/Settings → App → (?:\*\*)?\[?(.*)/g))
          if (!titles.some((title) => rest.startsWith(title)))
            wrong.push(
              `${at} names “${rest.slice(0, 30)}…” in Settings → App, which has no such part.`,
            );
    nothingWrong(wrong);
  });

  test("the variables in Configuration are read by the code, and the ones the code reads are told", () => {
    /** Given by the app to what it starts, not set by anybody. */
    const GIVEN = new Set([
      "OMP_APP_AGENT_NOTE",
      "OMP_APP_BROWSER_DOOR",
      "OMP_APP_HOST_SOCKET",
      "OMP_APP_WALL",
      "OMP_APP_YOUR_YES",
    ]);
    const VARIABLE = /\bOMP_APP_[A-Z0-9_]+\b/g;
    const readBy = new Map<string, string>();
    for (const file of filesOf(
      "packages/server/{src,scripts}/**/*.ts",
      "apps/desktop/src-tauri/src/**/*.rs",
    )) {
      const source = readFileSync(join(ROOT, file), "utf8").replace(/^\s*(?:\/\/|\/?\*).*$/gm, "");
      for (const [name] of source.matchAll(VARIABLE)) if (!readBy.has(name)) readBy.set(name, file);
    }
    const wrong: string[] = [];
    const told = new Set<string>();
    for (const { at, text } of linesOf("docs/configuration.md"))
      for (const [name] of text.matchAll(VARIABLE)) {
        told.add(name);
        if (!readBy.has(name)) wrong.push(`${at} tells of ${name}, which nothing reads.`);
      }
    // The ones for a build and for tests stand in Testing.
    for (const { text } of linesOf("docs/testing.md"))
      for (const [name] of text.matchAll(VARIABLE)) told.add(name);
    for (const [name, file] of readBy)
      if (!told.has(name) && !GIVEN.has(name))
        wrong.push(
          `${file} reads ${name}, which docs/configuration.md (or docs/testing.md, for one of a build or a test) does not tell.`,
        );
    nothingWrong(wrong);
  });

  test("every omp-app command in the pages exists", () => {
    const wrong: string[] = [];
    for (const page of ALL_PAGES)
      for (const { at, text, code } of linesOf(page)) {
        const inCode = code
          ? [text]
          : [...text.matchAll(/`([^`]+)`/g)].map(([, span = ""]) => span);
        for (const span of inCode) {
          // A folder among the downloads.
          if (span === "omp-app browser") continue;
          for (const [, command = ""] of span.matchAll(/(?<![\w./-])omp-app ([a-z][a-z-]*)/g)) {
            // A word that is no command is a folder to open.
            const parsed = parseLauncherArgs([command]);
            if (parsed.ok && parsed.args.command === "run")
              wrong.push(`${at} has “omp-app ${command}”, and there is no such command.`);
          }
        }
      }
    nothingWrong(wrong);
  });
});
