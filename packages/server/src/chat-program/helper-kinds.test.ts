/** The kinds of helpers a chat of a harness other than omp may start, beside what omp reads of the same files. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { type HelperKind, isAmong, readKinds } from "./helper-kinds";

let home = "";
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "kinds-")));
});
afterEach(() => removeTree(home));

const OWN = ".omp/agent";

/** Puts files into the home folder, by their paths in it; `null`: a folder. */
async function put(files: Readonly<Record<string, string | null>>): Promise<void> {
  for (const [path, text] of Object.entries(files))
    if (text === null) await mkdir(join(home, path), { recursive: true });
    else await Bun.write(join(home, path), text);
}
const kind = (name: string, more = "", text = `You are ${name}.`): string =>
  `---\nname: ${name}\ndescription: Does ${name}\n${more}---\n\n${text}\n`;
const kindsFor = (folder: string): HelperKind[] =>
  readKinds({ folder: join(home, folder), home, own: join(home, OWN) });

test("the nearest folder's kinds stand before the person's own; the settings turn one off or give it other models", async () => {
  await put({
    [`${OWN}/agents/scout.md`]: kind("scout", "model: a/own\n"),
    [`${OWN}/agents/mine.md`]: kind("mine", "model: a/own\n"),
    [`${OWN}/agents/off.md`]: kind("off"),
    [`${OWN}/config.yml`]:
      "task:\n  disabledAgents: [scout]\n  agentModelOverrides: { mine: 'a/set', builder: 'a/set' }\n",
    "work/.omp/agents/scout.md": kind("scout", "model: a/project\n"),
    "work/.omp/agents/builder.md": kind("builder", "model: a/project\n"),
    "work/app/.git": null,
    "work/app/.omp/config.yml":
      "task: { disabledAgents: ['off'], agentModelOverrides: { builder: ['b/one:high', 'b/two'] } }",
    "work/app/.omp/agents.md": "No folder of kinds.",
  });
  const told = (folder: string) =>
    kindsFor(folder).map(({ name, source, models }) => [name, source, ...models]);
  expect(told("work/app")).toEqual([
    ["builder", "project", "b/one:high", "b/two"],
    ["mine", "user", "a/set"],
    ["scout", "project", "a/project"],
  ]);
  expect(told("")).toEqual([
    ["mine", "user", "a/set"],
    ["off", "user"],
  ]);
});

test("a mistake in a file never gives a helper more: a list that is empty or none is a list of nothing", async () => {
  const lists = async (said: string) => {
    await put({ "app/.omp/agents/one.md": kind("one", said) });
    const [{ tools, skills, servers } = {} as HelperKind] = kindsFor("app");
    return { tools, skills, servers };
  };
  expect(await lists("")).toEqual({ tools: undefined, skills: undefined, servers: undefined });
  const nothing = { tools: [], skills: [], servers: [] };
  for (const said of ["", " []", " ''", " 7", " {read: true}", "\n  # - read"])
    expect(await lists(`tools:${said}\nskills:${said}\nmcp:${said}\n`)).toEqual(nothing);
  expect((await lists("mcp: none\n")).servers).toEqual([]);
  expect((await lists("mcp: false\n")).servers).toEqual([]);
  expect((await lists("mcp: '*'\n")).servers).toBeUndefined();
  expect(await lists("tools: read, Bash\nskills: [ship, 'app-*', 3]\nmcp: garden\n")).toEqual({
    tools: ["read", "Bash"],
    skills: ["ship", "app-*"],
    servers: ["garden"],
  });
  // What its head says cannot be read: no kind at all, not one without limits.
  await put({ "app/.omp/agents/one.md": kind("one", "tools: [read\n") });
  expect(kindsFor("app")).toEqual([]);
});

test("a name is among patterns by its whole, and among none where there are none", () => {
  expect(
    ["app-ship", "ship", "shipping"].filter((name) => isAmong(name, ["app-*", "ship"])),
  ).toEqual(["app-ship", "ship"]);
  expect(isAmong("ship", [])).toBeFalse();
  expect(isAmong("ship", undefined)).toBeTrue();
});

/** What omp itself makes of the same files, in the same words. */
const OMPS = `
import { discoverAgents } from "@oh-my-pi/pi-coding-agent/task/discovery";
const told = [];
for (const cwd of JSON.parse(process.argv.at(-1)))
  told.push((await discoverAgents(cwd)).agents
    .filter(({ source }) => source !== "bundled")
    .map(({ name, description, source, model, thinkingLevel, tools, skills, mcp, systemPrompt }) =>
      ({ name, description, source, models: model ?? [], thinkingLevel, tools, skills, servers: mcp, instructions: systemPrompt })));
console.log("told " + JSON.stringify(told));
`;

test("it is what omp reads itself", async () => {
  await put({
    // omp looks on above the home folder, where the tests' own may lie.
    ".omp/agents": null,
    [`${OWN}/agents/scout.md`]: kind("scout", "tools: read, grep\nmcp: none\n"),
    [`${OWN}/agents/mine.md`]: kind("mine", "thinking-level: low\nskills: []\n"),
    [`${OWN}/agents/notes.txt`]: kind("notes"),
    "work/.omp/agents/scout.md": kind(
      "scout",
      "model: [a/one:high, two]\nthinkingLevel: xhigh\nskills: ['app-*', ship]\nmcp: [garden]\ntools: [read, web_search]\nspawns: '*'\n",
      "Look around.\n\n---\n\nThen say it.",
    ),
    "work/.omp/agents/when.md":
      "---\nname: when\ndescription: Use when: it is needed\nmodel: a/one, b/two\nmcp: '*'\n---\nYes.\n",
    "work/.omp/agents/main.md": kind("main"),
    "work/.omp/agents/bare.md": "Only words.\n",
    "work/.omp/agents/silent.md": "---\nname: silent\n---\nWithout a description.\n",
    "work/app/.git": null,
    "work/app/deep": null,
    "other/.omp/agents/scout.md": kind("scout"),
  });
  const places = ["", "work", "work/app/deep", "other"];
  const omp = Bun.spawn(
    [process.execPath, "-e", OMPS, JSON.stringify(places.map((place) => join(home, place)))],
    {
      cwd: resolve(import.meta.dir, "../.."),
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: tmpdir() },
      stderr: "pipe",
    },
  );
  const [said, wrong] = await Promise.all([
    new Response(omp.stdout).text(),
    new Response(omp.stderr).text(),
    // Windows removes no folder a program still has files open in.
    omp.exited,
  ]);
  const line = said.split("\n").find((each) => each.startsWith("told "));
  if (line === undefined) throw new Error(wrong);
  const byName = (kinds: HelperKind[]) =>
    kinds.sort((one, other) => (one.name < other.name ? -1 : 1));
  const omps = (JSON.parse(line.slice(5)) as HelperKind[][]).map(byName);
  expect(places.map((place) => JSON.parse(JSON.stringify(kindsFor(place))))).toEqual(omps);
  expect(omps.map((kinds) => kinds.length)).toEqual([2, 3, 3, 2]);
}, 30_000);
