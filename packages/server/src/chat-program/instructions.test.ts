/** What a chat of a harness other than omp is told of what the person wrote, beside what omp makes of the same folders. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { readInstructions, withSkillPath } from "./instructions";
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
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { cfgSkills } from "@oh-my-pi/pi-coding-agent/extensibility/settings";
import { loadSkills } from "@oh-my-pi/pi-coding-agent/extensibility/skills";
import { loadProjectContextFiles } from "@oh-my-pi/pi-coding-agent/system-prompt";
const told = [];
for (const cwd of JSON.parse(process.argv.at(-1))) {
  const files = await loadProjectContextFiles({ cwd });
  const rules = (await loadCapability(ruleCapability.id, { cwd })).items.filter(({ path }) => path.endsWith("RULES.md"));
  const { skills } = await loadSkills({ ...cfgSkills.get(await Settings.loadReadOnly({ cwd })), cwd });
  told.push({
    files: [...files, ...rules].map(({ path, content }) => [path, content]),
    skills: skills.map(({ name, description, filePath, hide }) => [name, description, filePath, hide !== true]),
  });
}
console.log("told " + JSON.stringify(told));
`;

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
  ]);
  const line = said.split("\n").find((each) => each.startsWith("told "));
  if (line === undefined) throw new Error(wrong);
  // The tests' own folder may lie in a repository, whose files are above this home.
  const inHome = ([path]: readonly [string, string]): boolean => path.startsWith(home);
  const omps = (
    JSON.parse(line.slice(5)) as { files: [string, string][]; skills: unknown[] }[]
  ).map(({ files, skills }) => ({ files: files.filter(inHome), skills }));
  const ours = places.map((place) => {
    const { files, skills } = readInstructions(folders(place));
    return {
      files: files.map(({ path, text }) => [path, text] as const).filter(inHome),
      skills: skills.map((each) => [each.name, each.description, each.path, each.listed]),
    };
  });
  expect(ours as unknown).toEqual(omps);
}, 30_000);
