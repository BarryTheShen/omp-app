/**
 * omp stays in its places, so that the app can run a chat without it and an omp update changes few files. Its packages are
 * named by its chats' program (`chat-host/`), by what the server does with omp (`omp-host/`) and by six scripts of the
 * build, nowhere else; and what every harness's chats run on (`chat-program/`, `harness/`) reaches neither folder, also not
 * by way of a file elsewhere.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";

const REPOSITORY = resolve(import.meta.dir, "../../../..");
const SERVER = "packages/server";
const OMPS_FOLDERS = [`${SERVER}/src/chat-host/`, `${SERVER}/src/omp-host/`];
const OMPS_SCRIPTS = [
  "build-chat-host",
  "build-server",
  "chat-host-bun",
  "move-omp-patch",
  "native-addon",
  "omp-settings-ui",
].map((name) => `${SERVER}/scripts/${name}.ts`);

const TESTS = /\.(test|spec)\.tsx?$|\/(test|tests|e2e|bad-lines|fixtures|test-fixtures)\//;
const NOT_OURS = /(^|\/)(node_modules|dist|build|\.expo)\//;

/** A path as it stands in this file: on Windows both the search and `relative` give `\\`. */
const slashed = (path: string): string => path.replaceAll("\\", "/");

/** The code under `folder` of the tree at `root`, tests left out. */
const codeIn = (root: string, folder: string): string[] =>
  [...new Bun.Glob(`${folder}/**/*.{ts,tsx,mts,js,mjs,cjs}`).scanSync({ cwd: root })]
    .map(slashed)
    .filter((path) => !NOT_OURS.test(path) && !TESTS.test(path))
    .sort();

const read = (root: string, path: string): Promise<string> => Bun.file(join(root, path)).text();

/** A comment or a string, whichever begins first: a quote in a comment begins none, nor does `//` in a string. */
const COMMENT_OR_STRING =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g;

/** The files that name one of omp's packages in their code, for its types or for more, outside omp's places. */
async function strays(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const path of codeIn(root, "{apps,packages}")) {
    if (OMPS_FOLDERS.some((folder) => path.startsWith(folder)) || OMPS_SCRIPTS.includes(path))
      continue;
    const text = await read(root, path);
    if (!text.includes("@oh-my-pi/")) continue;
    const parts = text.match(COMMENT_OR_STRING) ?? [];
    // Also by the way to its folder (`../../node_modules/@oh-my-pi/…`), as omp's own places do.
    if (parts.some((part) => /^["'`]/.test(part) && part.includes("@oh-my-pi/"))) found.push(path);
  }
  return found;
}

const IMPORTS = {
  ts: new Bun.Transpiler({ loader: "ts" }),
  tsx: new Bun.Transpiler({ loader: "tsx" }),
};

/** The server's own files that `path` imports for more than their types. */
async function importsOf(root: string, path: string): Promise<string[]> {
  const loader = path.endsWith("x") ? IMPORTS.tsx : IMPORTS.ts;
  return loader
    .scanImports(await read(root, path))
    .filter((each) => each.path.startsWith("."))
    .map((each) => slashed(relative(root, Bun.resolveSync(each.path, dirname(join(root, path))))));
}

/** How what every harness runs on reaches omp's folders: each way, from its file to omp's. */
async function waysToOmp(root: string): Promise<string[]> {
  const from = [
    ...codeIn(root, `${SERVER}/src/chat-program`),
    ...codeIn(root, `${SERVER}/src/harness`).filter((path) => !path.endsWith("/harness/omp.ts")),
  ];
  const seen = new Set(from);
  const ways: string[] = [];
  const open = from.map((path) => [path]);
  for (let way = open.shift(); way !== undefined; way = open.shift())
    for (const next of await importsOf(root, way.at(-1) as string))
      if (OMPS_FOLDERS.some((folder) => next.startsWith(folder)))
        ways.push([...way, next].map((path) => path.replace(`${SERVER}/src/`, "")).join(" → "));
      else if (!seen.has(next)) {
        seen.add(next);
        open.push([...way, next]);
      }
  return ways;
}

let planted = "";
const plant = (path: string, code: string): Promise<number> =>
  Bun.write(join(planted, path), `${code}\n`);
beforeAll(async () => {
  // The folder itself: on macOS the way to it is a link, and an import is found by where it lies.
  planted = await realpath(await mkdtemp(join(tmpdir(), "omp-in-its-place-")));
});
afterAll(() => removeTree(planted));

test("no file outside omp's places names its packages, and nothing every harness runs on reaches them", async () => {
  expect(await strays(REPOSITORY)).toEqual([]);
  expect(await waysToOmp(REPOSITORY)).toEqual([]);
  // The scripts are there by these names: one that is gone is none of omp's places any more.
  for (const script of OMPS_SCRIPTS) expect(await read(REPOSITORY, script)).toContain("@oh-my-pi/");
});

test("one that does is found, however it asks for them; comments, tests and types say nothing", async () => {
  await plant("apps/ui/src/types.ts", 'import type { Message } from "@oh-my-pi/pi-wire";');
  await plant(
    "apps/ui/src/glob.ts",
    'const all = "**/*.ts";\nrequire("@oh-my-pi/pi-utils"); /* */',
  );
  await plant("packages/client/src/found.ts", "Bun.resolveSync(`@oh-my-pi/pi-ai`, here);");
  await plant(
    "packages/client/src/by-path.ts",
    'import { plan } from "../../../node_modules/@oh-my-pi/pi-coding-agent/src/plan";\nplan;',
  );
  await plant(
    "packages/client/src/words.ts",
    '// as "@oh-my-pi/pi-ai" does, `@oh-my-pi/pi-tui` too',
  );
  await plant("packages/client/src/a.test.ts", 'import "@oh-my-pi/pi-ai";');
  await plant(`${SERVER}/scripts/dev.ts`, 'import "@oh-my-pi/pi-ai";');
  await plant(`${SERVER}/scripts/build-server.ts`, 'import "@oh-my-pi/pi-ai";');
  await plant(`${SERVER}/src/chat-host/main.ts`, 'import "@oh-my-pi/pi-ai";\nexport const at = 1;');
  expect(await strays(planted)).toEqual([
    "apps/ui/src/glob.ts",
    "apps/ui/src/types.ts",
    "packages/client/src/by-path.ts",
    "packages/client/src/found.ts",
    `${SERVER}/scripts/dev.ts`,
  ]);

  await plant(
    `${SERVER}/src/chat-program/turns.ts`,
    'import { at } from "../chat-host/main";\nat;',
  );
  await plant(`${SERVER}/src/chat-program/file.ts`, 'import type { at } from "../chat-host/main";');
  await plant(`${SERVER}/src/chat-program/link.test.ts`, 'import "../chat-host/main";');
  await plant(`${SERVER}/src/harness/omp.ts`, 'import "../omp-host/version";');
  await plant(`${SERVER}/src/harness/harness.ts`, 'import "../process/omp-process";');
  await plant(`${SERVER}/src/process/omp-process.ts`, 'await import("../omp-host/version");');
  await plant(`${SERVER}/src/omp-host/version.ts`, "export const version = 1;");
  expect(await waysToOmp(planted)).toEqual([
    "chat-program/turns.ts → chat-host/main.ts",
    "harness/harness.ts → process/omp-process.ts → omp-host/version.ts",
  ]);
});
