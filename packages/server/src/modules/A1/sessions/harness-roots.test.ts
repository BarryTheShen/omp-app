import { afterEach, describe, expect, test } from "bun:test";
import { access, mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { EntryId, SessionFilePath } from "@omp-app/contracts";
import { removeTree } from "../fs/remove-tree";
import { SessionFileStore } from "./index";
import type { SessionFileStoreOptions } from "./types";

// The chats of a harness other than omp lie under a root of their own, in the same form: the list, a chat's opening, its
// pictures, its helpers and its delete work there as under omp's, and who cannot tell them apart sees omp's alone.

const WORKTREE_DATA = path.resolve(import.meta.dir, "../../../../../../.data");
const OMPS = "01b00000-0000-7000-8000-000000000001";
const NEWER = "01b00000-0000-7000-8000-000000000002";
const ECHOES = "01b00000-0000-7000-8000-000000000003";
const HEX = "ab".repeat(32);

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => removeTree(home)));
});

/** A chat's file with one message, last used at `at`. */
function chatFile(id: string, cwd: string, at: string, content: readonly object[] = []): string {
  const lines = [
    { type: "session", version: 3, id, timestamp: at, cwd },
    {
      type: "message",
      id: "m1",
      parentId: null,
      timestamp: at,
      message: {
        role: "user",
        content: [{ type: "text", text: `Hello ${id}` }, ...content],
        timestamp: Date.parse(at),
      },
    },
  ];
  return `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
}

/** Two of omp's chats and one of the echo's between them, all in one folder. */
async function chats(options: SessionFileStoreOptions = {}) {
  await mkdir(WORKTREE_DATA, { recursive: true });
  const home = await mkdtemp(path.join(WORKTREE_DATA, "harness-roots-"));
  homes.push(home);
  const cwd = path.join(home, "project");
  const omps = path.join(home, "agent", "sessions");
  const echoes = path.join(home, "app", "chats", "echo", "sessions");
  const store = new SessionFileStore({
    sessionsRoot: omps,
    others: [{ id: "echo", root: echoes }],
    home,
    tempRoot: path.join(home, "tmp"),
    ...options,
  });
  const folder = path.basename(store.bucketPath(cwd));
  const files = {
    omps: path.join(omps, folder, `2026-12-01T10-00-00-000Z_${OMPS}.jsonl`),
    echoes: path.join(echoes, folder, `2026-12-01T11-00-00-000Z_${ECHOES}.jsonl`),
    newer: path.join(omps, folder, `2026-12-01T12-00-00-000Z_${NEWER}.jsonl`),
  };
  await mkdir(path.join(omps, folder), { recursive: true });
  await mkdir(path.join(echoes, folder), { recursive: true });
  await mkdir(cwd, { recursive: true });
  await writeFile(files.omps, chatFile(OMPS, cwd, "2026-12-01T10:00:00.000Z"));
  await writeFile(files.echoes, chatFile(ECHOES, cwd, "2026-12-01T11:00:00.000Z"));
  await writeFile(files.newer, chatFile(NEWER, cwd, "2026-12-01T12:00:00.000Z"));
  return { store, home, cwd, omps, echoes, folder, files };
}

const gone = (file: string): Promise<boolean> =>
  access(file).then(
    () => false,
    () => true,
  );

describe("the chats of several harnesses", () => {
  test("a list has omp's alone, or with `harnesses` everyone's in one order, each named", async () => {
    const { store, cwd } = await chats();
    const rows = async (args: Parameters<SessionFileStore["listSessions"]>[0]) =>
      (await store.listSessions(args)).sessions.map(({ id, harness }) => [id, harness]);
    expect(await rows({ folder: cwd })).toEqual([
      [NEWER, undefined],
      [OMPS, undefined],
    ]);
    const all = [
      [NEWER, undefined],
      [ECHOES, "echo"],
      [OMPS, undefined],
    ];
    expect(await rows({ folder: cwd, harnesses: true })).toEqual(all);
    expect(await rows({ harnesses: true })).toEqual(all);

    const first = await store.listSessions({ folder: cwd, harnesses: true, limit: 2 });
    expect(first.sessions.map(({ id }) => id)).toEqual([NEWER, ECHOES]);
    const cursor = first.nextCursor ?? undefined;
    expect(await rows({ folder: cwd, harnesses: true, limit: 2, cursor })).toEqual([
      [OMPS, undefined],
    ]);
  });

  test("a chat at work without a file yet is told to who asked for its harness", async () => {
    const runningIn = () => [{ id: "starts" }, { id: "echo-starts", harness: "echo" }];
    const { store, cwd } = await chats({ runningIn });
    expect((await store.listSessions({ folder: cwd })).running).toEqual([{ id: "starts" }]);
    expect((await store.listSessions({ folder: cwd, harnesses: true })).running).toEqual([
      { id: "starts" },
      { id: "echo-starts", harness: "echo" },
    ]);
  });

  test("a chat is found by its id under any root", async () => {
    const { store, cwd, files } = await chats();
    expect(await store.resolveThread(ECHOES)).toEqual({ cwd, sessionFile: files.echoes });
    expect(await store.named(ECHOES)).toBe(true);
    expect(await store.findSession(ECHOES)).toMatchObject({ id: ECHOES, harness: "echo" });
    expect((await store.findSession(OMPS))?.harness).toBeUndefined();
  });

  test("a folder with only another harness's chats is told to who asked for these", async () => {
    const { store, home, cwd, echoes } = await chats();
    const alone = path.join(home, "alone");
    const kept = path.join(echoes, store.bucketName(alone));
    await mkdir(kept, { recursive: true });
    await writeFile(
      path.join(kept, "2026-12-01T13-00-00-000Z_alone.jsonl"),
      chatFile("alone", alone, "2026-12-01T13:00:00.000Z"),
    );
    // Opened by an app that asks for omp's chats alone, its list would be empty.
    expect((await store.listFolders()).folders).toEqual([cwd]);
    expect((await store.listFolders({ harnesses: true })).folders).toEqual([alone, cwd]);
  });

  test("its messages are read, its pictures from beside its own root", async () => {
    const { store, cwd, echoes, files } = await chats();
    const picture = { type: "image", mimeType: "image/png", data: `blob:sha256:${HEX}` };
    await writeFile(
      files.echoes,
      chatFile(ECHOES, cwd, "2026-12-01T11:00:00.000Z", [picture]),
      "utf8",
    );
    const blobs = path.join(path.dirname(echoes), "blobs");
    await mkdir(blobs, { recursive: true });
    await writeFile(path.join(blobs, HEX), "a picture");
    const sessionFile = SessionFilePath.parse(files.echoes);
    const { entries } = await store.readEntryWindow({ sessionFile });
    const saved = Buffer.from("a picture").toString("base64");
    expect(JSON.stringify(entries)).toContain(saved);
    const { entry } = await store.readEntryOutput({ sessionFile, entryId: EntryId.parse("m1") });
    expect(JSON.stringify(entry)).toContain(saved);
  });

  test("its helpers are listed and read", async () => {
    const { store, cwd, files } = await chats();
    const helper = path.join(files.echoes.slice(0, -".jsonl".length), "Helper.jsonl");
    await mkdir(path.dirname(helper), { recursive: true });
    await writeFile(helper, chatFile("helper", cwd, "2026-12-01T11:10:00.000Z"));
    const { transcripts } = await store.listSubagents(files.echoes);
    expect(transcripts.map(({ agentId }) => agentId)).toEqual(["Helper"]);
    const { entries } = await store.readSubagent({ sessionFile: helper });
    expect(JSON.stringify(entries)).toContain("Hello helper");
  });

  test("its delete takes its file and what lies beside it, and nothing outside its root", async () => {
    const { store, home, cwd, echoes, folder, files } = await chats();
    const beside = files.echoes.slice(0, -".jsonl".length);
    await mkdir(beside, { recursive: true });
    await writeFile(path.join(beside, "notes.md"), "notes");
    await store.deleteSession({ folder: cwd, sessionFile: files.echoes });
    expect([await gone(files.echoes), await gone(beside)]).toEqual([true, true]);
    expect([await gone(files.omps), await gone(files.newer)]).toEqual([false, false]);

    // A folder in the root that leads elsewhere: its chat is listed for its folder, and stays.
    const elsewhere = path.join(home, "elsewhere");
    const kept = path.join(elsewhere, path.basename(files.echoes));
    await mkdir(elsewhere);
    await writeFile(kept, chatFile(ECHOES, cwd, "2026-12-01T11:00:00.000Z"));
    await removeTree(path.join(echoes, folder));
    await symlink(elsewhere, path.join(echoes, folder));
    await expect(
      store.deleteSession({ folder: cwd, sessionFile: files.echoes }),
    ).rejects.toMatchObject({ appError: { code: "not_found" } });
    expect(await gone(kept)).toBe(false);
  });

  test("whether it is open elsewhere is asked with its file, and only omp's chats can be an agent's", async () => {
    const asked: string[] = [];
    const fenced: string[] = [];
    const { store, cwd, files } = await chats({
      leaseProbe: (_id, file) => {
        asked.push(file);
        return file.includes("echo") ? "active" : "inactive";
      },
      fenced: (_folder, id) => {
        fenced.push(id ?? "");
        return undefined;
      },
    });
    const { sessions } = await store.listSessions({ folder: cwd, harnesses: true });
    expect(sessions.map(({ liveness }) => liveness.lease)).toEqual(["free", "held", "free"]);
    expect(asked.sort()).toEqual(Object.values(files).sort());
    expect(new Set(fenced)).toEqual(new Set([OMPS, NEWER]));
  });
});
