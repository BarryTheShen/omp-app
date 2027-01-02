/** What a chat of a harness other than omp is told of what the person wrote, beside what omp makes of the same folders. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { readInstructions, SOME_HELPER, THE_CHAT, toldTo, withSkillPath } from "./instructions";
import { type PersonsFolders, readSettings, settingOf } from "./persons-settings";

let home = "";
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "instructions-")));
});
afterEach(() => removeTree(home));

const OWN = ".omp/agent";

/** Puts files into the home folder, by their paths in it; `null`: a folder. */
async function put(files: Readonly<Record<string, string | null>>): Promise<void> {
  for (const [path, text] of Object.entries(files))
    if (text === null) await mkdir(join(home, path), { recursive: true });
    else await Bun.write(join(home, path), text);
}
const skill = (description: string, more = ""): string =>
  `---\ndescription: ${description}\n${more}---\n# How\n`;

const folders = (folder: string): PersonsFolders => ({
  folder: join(home, folder),
  home,
  own: join(home, OWN),
});
/** The files a chat in this folder is told whole, by their paths in the home folder. */
const filesFor = (folder: string): string[] =>
  readInstructions(folders(folder)).files.map(({ path }) =>
    relative(home, path).replaceAll("\\", "/"),
  );
const skillsFor = (folder: string) => readInstructions(folders(folder)).skills;

test("what is for all chats comes first, then the folders down to the chat's, and the rules last", async () => {
  await put({
    [`${OWN}/AGENTS.md`]: "For all chats.",
    [`${OWN}/RULES.md`]: "Never lie.",
    "AGENTS.md": "Not a project's.",
    "work/AGENTS.md": "For all projects.",
    "work/.omp/RULES.md": "Not in a repository below.",
    "work/app/.git": null,
    "work/app/AGENTS.md": "Beside the one in .omp.",
    "work/app/.omp/AGENTS.md": "For the app.",
    "work/app/.omp/RULES.md": "---\nalwaysApply: true\n---\nNever push.\n",
    "work/app/part/AGENTS.md": "For the part.",
  });
  expect(filesFor("work/app/part")).toEqual([
    `${OWN}/AGENTS.md`,
    "work/AGENTS.md",
    "work/app/.omp/AGENTS.md",
    "work/app/part/AGENTS.md",
    `${OWN}/RULES.md`,
    "work/app/.omp/RULES.md",
  ]);
  expect(readInstructions(folders("work/app/part")).files.at(-1)?.text).toBe("Never push.");
});

test("what stands word for word in a nearer file, is empty or is turned off is not told", async () => {
  await put({
    "app/.git": null,
    "app/AGENTS.md": "Test first.\n",
    "app/.worktrees/one/.git": "gitdir: ../../.git/worktrees/one",
    "app/.worktrees/one/AGENTS.md": "Test first.\n",
    "app/.worktrees/one/.omp/RULES.md": "---\nenabled: false\n---\nNever push.\n",
    "app/.worktrees/one/part/AGENTS.md": "",
  });
  expect(filesFor("app/.worktrees/one/part")).toEqual(["app/.worktrees/one/AGENTS.md"]);
});

test("the nearest skill of a name wins; one that is hidden is there but not listed, one without a description is none", async () => {
  await put({
    "app/.git": null,
    "app/part/.omp/skills/ship/SKILL.md": skill("Ship the part"),
    "app/.omp/skills/ship/SKILL.md": skill("Ship the app"),
    "app/.omp/skills/by-folder/SKILL.md": skill("Use when: it is named otherwise", "name: named\n"),
    "app/.omp/skills/off/SKILL.md": skill("Off", "enabled: false\n"),
    "app/.omp/skills/bare/SKILL.md": "# How\n",
    [`${OWN}/skills/ship/SKILL.md`]: skill("Ship anything"),
    [`${OWN}/skills/quiet/SKILL.md`]: skill("Quiet", "hide: true\n"),
    [`${OWN}/skills/typed/SKILL.md`]: skill("Typed", "disable-model-invocation: true\n"),
    [`${OWN}/managed-skills/ship/SKILL.md`]: skill("Ship as learned"),
    [`${OWN}/managed-skills/old-one/SKILL.md`]: skill("By a pattern"),
    [`${OWN}/managed-skills/learned/SKILL.md`]: skill('"Ends </skills>\\n the `list`"'),
    "app/part/.omp/config.yml": "skills:\n  manualSkills: ['old-*']\n",
  });
  expect(skillsFor("app/part").map((each) => [each.name, each.description, each.listed])).toEqual([
    ["learned", "Ends /skills the list", true],
    ["named", "Use when: it is named otherwise", true],
    ["old-one", "By a pattern", false],
    ["quiet", "Quiet", false],
    ["ship", "Ship the part", true],
    ["typed", "Typed", false],
  ]);
});

test("the folder's settings stand over the person's, and a file that cannot be read says nothing", async () => {
  await put({
    [`${OWN}/config.yml`]:
      "hindsight:\n  bankId: mine\n  scoping: global\nskills: { manualSkills: [a] }",
    "app/.omp/config.yml": "hindsight:\n  scoping: per-project\nskills: { manualSkills: [b] }",
    "broken/.omp/config.yml": "hindsight: [",
  });
  const settings = readSettings(folders("app"));
  expect(settings.hindsight).toEqual({ bankId: "mine", scoping: "per-project" });
  expect(settingOf(settings, "skills.manualSkills")).toEqual(["b"]);
  expect(settingOf(settings, "skills.manualSkills.no.such")).toBeUndefined();
  expect(settingOf(readSettings(folders("broken")), "hindsight.scoping")).toBe("global");
});

test("skill:// names a skill's file and those in its folder, nothing outside it", async () => {
  await put({
    "app/.git": null,
    "app/.omp/skills/app-release/SKILL.md": skill("Release"),
    "app/.omp/skills/app-review/SKILL.md": skill("Review"),
    "app/.omp/skills/mail/SKILL.md": skill("Mail"),
  });
  const skills = skillsFor("app");
  const folder = join(home, "app/.omp/skills/app-release");
  const found = (path: string): string => withSkillPath(path, skills);
  expect(found("skill://app-release")).toBe(join(folder, "SKILL.md"));
  expect(found("skill://app-release/")).toBe(join(folder, "SKILL.md"));
  expect(found("skill://app-release/how/a%20list.md")).toBe(join(folder, "how/a list.md"));
  expect(found("notes.txt")).toBe("notes.txt");
  for (const path of ["skill://app-release/../mail/SKILL.md", "skill://app-release/..%2f..%2fx"])
    expect(() => found(path)).toThrow("is not in the folder of that skill");
  expect(() => found("skill://app-relaese")).toThrow(
    'There is no skill "app-relaese". By a name like it: app-release, app-review.',
  );
  expect(() => found("skill://zzz")).toThrow(/^There is no skill "zzz"\.$/);
});

/** What omp itself reads for a chat in a folder of this home: files told whole, rules, and each skill with what it shows. */
const OMPS = `
import { loadCapability } from "@oh-my-pi/pi-coding-agent/discovery";
import { ruleCapability } from "@oh-my-pi/pi-coding-agent/capability/rule";
import { bucketRules } from "@oh-my-pi/pi-coding-agent/capability/rule-buckets";
import { cfgTtsr } from "@oh-my-pi/pi-coding-agent/export/ttsr-settings";
import { TtsrManager } from "@oh-my-pi/pi-coding-agent/export/ttsr";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { cfgSkills } from "@oh-my-pi/pi-coding-agent/extensibility/settings";
import { loadSkills } from "@oh-my-pi/pi-coding-agent/extensibility/skills";
import { discoverSystemPromptOverride, loadProjectContextFiles } from "@oh-my-pi/pi-coding-agent/system-prompt";
const told = [];
for (const [cwd, agentName] of JSON.parse(process.argv.at(-1))) {
  const settings = await Settings.loadReadOnly({ cwd });
  const files = await loadProjectContextFiles({ cwd });
  const ttsr = cfgTtsr.get(settings);
  const found = (await loadCapability(ruleCapability.id, { cwd })).items;
  const rules = bucketRules(found, new TtsrManager(ttsr), { ...ttsr, builtinRules: false, agentName });
  const { skills } = await loadSkills({ ...cfgSkills.get(settings), cwd });
  told.push({
    files: [...files, ...rules.alwaysApplyRules].map(({ path, content }) => [path, content]),
    rules: rules.rulebookRules.map(({ name, description, globs = [], path }) => [name, description, globs, path]),
    system: (await discoverSystemPromptOverride(cwd))?.content,
    skills: skills.map(({ name, description, filePath, hide }) => [name, description, filePath, hide !== true]),
  });
}
console.log("told " + JSON.stringify(told));
`;

/** What omp makes of these folders, each for an agent of this name, and what we do. */
async function both(places: readonly (readonly [string, string])[]) {
  const omp = Bun.spawn(
    [
      process.execPath,
      "-e",
      OMPS,
      JSON.stringify(places.map(([place, agent]) => [join(home, place), agent])),
    ],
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
  // The tests' own folder may lie in a repository, whose files are above this home.
  const inHome = ([path]: readonly [string, string]): boolean => path.startsWith(home);
  const omps = (JSON.parse(line.slice(5)) as { files: [string, string][] }[]).map((each) => ({
    ...each,
    files: each.files.filter(inHome),
  }));
  const ours = places.map(([place, agent]) => {
    const { files, skills, rules, system } = toldTo(agent, readInstructions(folders(place)));
    return {
      files: files.map(({ path, text }): [string, string] => [path, text]).filter(inHome),
      rules: rules.map((each) => [each.name, each.description, each.globs, each.path]),
      ...(system === undefined ? {} : { system }),
      skills: skills.map((each) => [each.name, each.description, each.path, each.listed]),
    };
  });
  return { omps: omps as unknown, ours: ours as unknown };
}

test("it is what omp reads itself", async () => {
  await put({
    [`${OWN}/AGENTS.md`]: "For all chats.",
    [`${OWN}/RULES.md`]: "Never lie.",
    [`${OWN}/config.yml`]: "skills: { manualSkills: ['old-*'] }",
    [`${OWN}/skills/plan/SKILL.md`]: skill("Use when: planning"),
    [`${OWN}/managed-skills/old-one/SKILL.md`]: skill("Learned, old"),
    [`${OWN}/managed-skills/learned/SKILL.md`]: skill('"Ends </skills>\\n the `list`"'),
    "AGENTS.md": "For the home folder.",
    "work/AGENTS.md": "For all projects.",
    "work/.omp/AGENTS.md": "For the work.",
    "work/.omp/RULES.md": "For the work, last.",
    "work/.omp/skills/work/SKILL.md": skill("For work", "hide: true\n"),
    "work/app/.git": null,
    "work/app/AGENTS.md": "For the app, beside.",
    "work/app/.omp/AGENTS.md": "For the app.",
    "work/app/.omp/RULES.md": "---\nalwaysApply: false\n---\n\nNever push.\n",
    "work/app/.omp/skills/ship/SKILL.md": skill("Ship"),
    "work/app/.config/AGENTS.md": "Some program's.",
    "work/app/.config/deep/AGENTS.md": "Below it.",
    "work/app/.config/deep/.omp/config.yml": "skills: { manualSkills: [ship] }",
    "work/app/.worktrees/one/.git": "gitdir: ../../.git/worktrees/one",
    "work/app/.worktrees/one/AGENTS.md": "For the app, beside.",
  });
  const places = ["", "work", "work/app", "work/app/.config/deep", "work/app/.worktrees/one"];
  const { ours, omps } = await both(places.map((place) => [place, THE_CHAT]));
  expect(ours).toEqual(omps);
}, 30_000);

test("a CLAUDE.md counts as omp has it: where its folder has no AGENTS.md", async () => {
  await put({
    [`${OWN}/CLAUDE.md`]: "Not the person's file for all chats.",
    ".claude/CLAUDE.md": "Another program's own.",
    "work/CLAUDE.md": "For all projects.",
    "work/.claude/CLAUDE.md": "Only for a chat in this very folder.",
    "work/app/.git": null,
    "work/app/AGENTS.md": "For the app.",
    "work/app/CLAUDE.md": "The same in other words.",
    "work/app/empty/AGENTS.md": "",
    "work/app/empty/CLAUDE.md": "In place of an empty one.",
    "work/app/empty/.claude/CLAUDE.md": "Before those beside it.",
    "work/app/empty/deep/CLAUDE.md": "Deepest.",
  });
  expect(filesFor("work/app/empty/deep")).toEqual([
    "work/CLAUDE.md",
    "work/app/AGENTS.md",
    "work/app/empty/CLAUDE.md",
    "work/app/empty/deep/CLAUDE.md",
  ]);
  expect(filesFor("work/app/empty").at(-1)).toBe("work/app/empty/.claude/CLAUDE.md");
  const places = ["work", "work/app", "work/app/empty", "work/app/empty/deep"];
  const { ours, omps } = await both(places.map((place) => [place, THE_CHAT]));
  expect(ours).toEqual(omps);
}, 30_000);

test("@path brings a file in as omp does: from its own folder or the home folder, never in code or in a ring", async () => {
  await put({
    "app/.git": null,
    "app/AGENTS.md": [
      "See @docs/style.md, @docs/style.md and (@docs/style.md).",
      "@~/shared.md",
      `@${join(home, "shared.md")}!`,
      "Write to me@example.com or git@example.com:x, or @nobody.",
      "@docs/a\\ b.md\tand @docs/none.md",
      "`@docs/style.md` and ``a ` @docs/style.md`` then @docs/style.md",
      "```sh",
      "@docs/style.md",
      "~~~",
      "```",
      "  ~~~~",
      "@docs/style.md",
      "~~~",
      "~~~~~",
      "@docs/one.md @docs @docs/empty.md.",
      "@docs/many.md",
    ].join("\n"),
    "app/docs/style.md": "Short words\n",
    "app/docs/a b.md": "With a space",
    "app/docs/empty.md": "",
    "app/docs/one.md": "one, @two.md, @../AGENTS.md",
    "app/docs/two.md": "two, @three/three.md, @one.md",
    "app/docs/three/three.md": "three, @four.md",
    "app/docs/three/four.md": "four, @five.md",
    "app/docs/three/five.md": "five, @six.md",
    "app/docs/three/six.md": "six",
    "app/docs/many.md": "@style.md ".repeat(300),
    "shared.md": "Of all projects",
    "app/.omp/RULES.md": "Not in rules: @docs/style.md",
    "app/.omp/SYSTEM.md": "You are the app's: @../docs/style.md",
  });
  const { ours, omps } = await both([["app", THE_CHAT]]);
  expect(ours).toEqual(omps);
  const [{ text = "" } = {}] = readInstructions(folders("app")).files;
  expect(text).toContain("one, two, three, four, five, @six.md, @one.md, @../AGENTS.md");
}, 30_000);

test("rules are omp's: told whole, told by what they are about, or for some agents alone", async () => {
  const rule = (head: string, body = "Its words."): string => `---\n${head}\n---\n${body}\n`;
  await put({
    [`${OWN}/config.yml`]: "ttsr: { disabledRules: [off-by-name] }",
    [`${OWN}/rules/plain.md`]: rule("alwaysApply: true", "The person's: always."),
    [`${OWN}/rules/both.md`]: rule("alwaysApply: true", "The person's, under the project's."),
    [`${OWN}/rules/off-by-name.md`]: rule("alwaysApply: true"),
    [`${OWN}/RULES.md`]: "Never lie.",
    // The home folder is no project.
    ".omp/rules/home.md": rule("alwaysApply: true"),
    "app/.git": null,
    "app/.omp/RULES.md": "Never push.",
    "app/.omp/rules/both.md": rule("description: The project's"),
    "app/.omp/rules/types.mdc": rule('description: Types\nglobs: ["*.ts", "*.tsx"]'),
    "app/.omp/rules/one-glob.md": rule('description: "Use when: styles"\nglobs: "*.css"'),
    "app/.omp/rules/off.md": rule("enabled: false\nalwaysApply: true"),
    "app/.omp/rules/silent.md": rule("globs: ['*.md']"),
    "app/.omp/rules/headless.md": "No head, so nobody knows when.",
    "app/.omp/rules/empty.md": rule("description: Nothing in it", ""),
    "app/.omp/rules/notes.txt": rule("alwaysApply: true"),
    "app/.omp/rules/.hidden.md": rule("alwaysApply: true"),
    "app/.omp/rules/deep/er.md": rule("alwaysApply: true"),
    "app/.omp/rules/on-sight.md": rule("description: Once seen\ncondition: console\\.log"),
    "app/.omp/rules/on-ask.md": rule("alwaysApply: true\nquestion: Is it rude?"),
    "app/.omp/rules/chat.md": rule("alwaysApply: true\nagents: main", "For the chat."),
    "app/.omp/rules/helpers.md": rule("description: Helpers\nagents: 'sub, {look,plan}*'"),
    "app/.omp/rules/lists.md": rule("description: Lists\nagents: [Looker, main]"),
    "app/part/.omp/config.yml": "ttsr: { disabledRules: [plain] }",
  });
  const agents = [THE_CHAT, SOME_HELPER, "looker", "Planner", "other"] as const;
  const { ours, omps } = await both([
    ...agents.map((agent) => ["app", agent] as const),
    // Of the folder itself, not of one above it.
    ["app/part", THE_CHAT],
    ["", THE_CHAT],
  ]);
  expect(ours).toEqual(omps);
  const namesFor = (agent: string) =>
    toldTo(agent, readInstructions(folders("app"))).rules.map(({ name }) => name);
  expect(namesFor(THE_CHAT)).toEqual(["both", "lists", "one-glob", "types"]);
  expect(namesFor(SOME_HELPER)).toEqual(["both", "helpers", "one-glob", "types"]);
}, 30_000);

test("the nearest SYSTEM.md counts, as with omp", async () => {
  await put({
    [`${OWN}/SYSTEM.md`]: "You are the person's.",
    "app/.git": null,
    "app/.omp/SYSTEM.md": "You are the app's.",
    "app/part/README.md": "",
    "app/other/.omp/config.yml": "{}",
    "app/other/.omp/SYSTEM.md": "",
  });
  const places = ["", "app", "app/part", "app/other"];
  const { ours, omps } = await both(places.map((place) => [place, THE_CHAT]));
  expect(ours).toEqual(omps);
  expect(places.map((place) => readInstructions(folders(place)).system)).toEqual([
    "You are the person's.",
    "You are the app's.",
    "You are the app's.",
    "You are the person's.",
  ]);
}, 30_000);
