import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { FolderPath, SessionFilePath, ThreadId } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import type { SessionLease } from "../process/session-lease";
import type { ChatStart } from "./harness";
import { homeFolderArguments, type OmpHarnessOptions, ompHarness, ompProgram } from "./omp";

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => removeTree(folder)));
});

async function temporaryFolder(): Promise<FolderPath> {
  const folder = await mkdtemp(join(tmpdir(), "omp-app-harness-"));
  folders.push(folder);
  return FolderPath.parse(folder);
}

/** An `OMP_APP_DATA_DIR` where the tests run would move the app's data out of the temporary home. */
const own = (extra: Readonly<Record<string, string | undefined>> = {}) => ({
  OMP_APP_DATA_DIR: undefined,
  PI_CONFIG_FILES: undefined,
  ...extra,
});

const POLICY = "codexResets:\n  autoRedeem: no\nclaudeResets:\n  autoRedeem: no\n";

/** omp's program for a chat whose folder is the home folder's `work`. */
async function programIn(
  home: FolderPath,
  env: Readonly<Record<string, string | undefined>> = own(),
) {
  const folder = join(home, "work");
  await mkdir(folder, { recursive: true });
  return ompProgram({ chatCommand: ["chat-host", "chat"], folder, homeDir: home, env })();
}

describe("the app's policy on saved provider resets, among omp's settings files", () => {
  test("it comes after the files the chat is given, in the app's data folder", async () => {
    const home = await temporaryFolder();
    const given = join(home, "existing.yml");
    const { env } = await programIn(home, own({ PI_CONFIG_FILES: given }));
    // The list's separator is the system's: `:`, or `;` on Windows, where `:` is in every `C:\…` path.
    const files = String(env.PI_CONFIG_FILES).split(delimiter);
    expect(files).toEqual([given, join(home, ".omp", "app", "omp-app-usage-reset-policy.yml")]);
    expect(await readFile(files[1] as string, "utf8")).toBe(POLICY);
  });

  test("it is in the folder OMP_APP_DATA_DIR names", async () => {
    const home = await temporaryFolder();
    const appData = await temporaryFolder();
    const { env } = await programIn(home, own({ OMP_APP_DATA_DIR: appData }));
    const policy = join(appData, "omp-app-usage-reset-policy.yml");
    expect(env.PI_CONFIG_FILES).toBe(policy);
    expect(await readFile(policy, "utf8")).toBe(POLICY);
  });

  test("one that says the same is left as it is, and a stale one is replaced", async () => {
    const home = await temporaryFolder();
    const policy = join(home, ".omp", "app", "omp-app-usage-reset-policy.yml");
    await mkdir(join(home, ".omp", "app"), { recursive: true });
    await writeFile(policy, "codexResets:\n  autoRedeem: yes\n");
    await programIn(home);
    expect(await readFile(policy, "utf8")).toBe(POLICY);
    const before = await stat(policy);
    await programIn(home);
    const after = await stat(policy);
    expect(after.ino).toBe(before.ino);
    expect(after.mtimeMs).toBe(before.mtimeMs);
  });

  test("omp starts although a folder in the app's data cannot be read", async () => {
    const home = await temporaryFolder();
    const appData = join(home, "app-data");
    const drafts = join(appData, "drafts");
    await mkdir(drafts, { recursive: true });
    await chmod(drafts, 0o000);
    try {
      const { env } = await programIn(home, own({ OMP_APP_DATA_DIR: appData }));
      expect(await readFile(String(env.PI_CONFIG_FILES), "utf8")).toBe(POLICY);
    } finally {
      await chmod(drafts, 0o755);
    }
  });
});

describe("the arguments for the chat's folder (issue 1143)", () => {
  test("only the home folder itself gets --allow-home; a subfolder or another folder does not", async () => {
    const root = await temporaryFolder();
    const home = join(root, "home");
    const project = join(home, "project");
    const other = join(root, "other");
    await mkdir(project, { recursive: true });
    await mkdir(other, { recursive: true });

    expect(await homeFolderArguments(home, home)).toEqual(["--allow-home"]);
    expect(await homeFolderArguments(project, home)).toEqual([]);
    expect(await homeFolderArguments(other, home)).toEqual([]);
  });

  test("the home folder is compared by its real path, so a link to it counts, and a missing folder does not", async () => {
    const root = await temporaryFolder();
    const home = join(root, "home");
    const link = join(root, "home-link");
    await mkdir(home, { recursive: true });
    await symlink(home, link);

    expect(await homeFolderArguments(link, home)).toEqual(["--allow-home"]);
    expect(await homeFolderArguments(join(root, "missing"), home)).toEqual([]);
  });
});

describe("omp as the server's harness", () => {
  const threadId = ThreadId.parse("thread-harness");
  const file = SessionFilePath.parse("/sessions/--work--/thread-harness.jsonl");

  const omp = (home: FolderPath, options: Partial<OmpHarnessOptions> = {}) =>
    ompHarness({
      agentDir: join(home, "agent"),
      homeDir: home,
      env: own({ OMP_APP_DATA_DIR: join(home, "app") }),
      chatCommand: ["chat-host", "chat"],
      program: { version: "1.2.3", methods: [], features: [] },
      problem: null,
      lease: async () => "inactive",
      signedInAt: () => null,
      ...options,
    });

  test("a chat starts with omp's flags for what it goes on with, then what this chat gets beside them", async () => {
    const home = await temporaryFolder();
    const folder = FolderPath.parse(join(home, "work"));
    const harness = omp(home, {
      beside: (chat) => ({ args: ["--no-tools"], env: { ASKED_FOR: chat.folder } }),
    });
    const program = (chat: Partial<ChatStart>) => harness.start({ threadId, folder, ...chat });

    expect(await program({})).toMatchObject({
      command: ["chat-host", "chat"],
      args: ["--no-tools"],
      env: { ASKED_FOR: folder },
      file: null,
    });
    expect(await program({ goesOn: "newest" })).toMatchObject({
      args: ["--continue", "--no-tools"],
      file: null,
    });
    expect(
      await program({ goesOn: file, model: { provider: "fake", modelId: "fake-model" } }),
    ).toMatchObject({
      args: ["--resume", file, "--model", "fake/fake-model", "--no-tools"],
      file,
    });
  });

  test("its lease says at a quick look whether the chat is open elsewhere, also that nobody can tell", async () => {
    const home = await temporaryFolder();
    let lease: SessionLease = "active";
    const asked: string[] = [];
    const harness = omp(home, {
      lease: async (id) => {
        asked.push(id);
        return lease;
      },
    });
    const chat = { id: threadId, file };
    expect(await harness.heldElsewhere(chat)).toBe("yes");
    lease = "inactive";
    expect(await harness.heldElsewhere(chat)).toBe("no");
    lease = "unknown";
    expect(await harness.heldElsewhere(chat)).toBe("unknown");
    lease = "active";
    expect(await harness.heldElsewhere(chat, { thorough: true })).toBe("yes");
    expect(asked).toEqual([threadId, threadId, threadId, threadId]);
    // This server's own program holds the lease as well: it is not asked about.
    await harness.heldElsewhere(chat, { thorough: true, ownPid: process.pid });
    expect(asked).toHaveLength(4);
  });

  test("what a new chat starts from changed when a settings file did, or somebody signed in, whichever is later", async () => {
    const home = await temporaryFolder();
    const folder = FolderPath.parse(join(home, "work"));
    await mkdir(join(home, "agent"), { recursive: true });
    await writeFile(join(home, "agent", "config.yml"), "theme: dark\n");
    const { mtimeMs } = await stat(join(home, "agent", "config.yml"));
    const later = Math.ceil(mtimeMs) + 60_000;
    expect(await omp(home).setUpAt(folder)).toBeGreaterThanOrEqual(Math.floor(mtimeMs));
    expect(await omp(home).setUpAt(folder)).toBeLessThan(later);
    expect(await omp(home, { signedInAt: () => later }).setUpAt(folder)).toBe(later);
  });
});
