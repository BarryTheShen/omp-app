import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type Agent,
  AgentId,
  type FolderPath,
  type SessionFilePath,
  ThreadId,
} from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { sessionBucketPath } from "../modules/A1/sessions/paths";
import { SessionFileStore } from "../modules/A1/sessions/store";
import { ChatBook } from "./chat-book";
import { AgentsFence } from "./fence";
import { AgentStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const agent = (id: string): Agent => ({
  id,
  name: id,
  about: "",
  brief: "Look.",
  model: null,
  on: true,
  wakes: [],
  can: { tools: [], reads: [], writes: [], hosts: [] },
  jobsADay: 20,
  dollarsAWeek: null,
  createdAt: 0,
  updatedAt: 0,
});

/** The person's chats and two agents' on real files, as omp keeps them. */
async function rig() {
  await Bun.write(join(DATA, ".keep"), "");
  const home = await mkdtemp(join(DATA, "fence-"));
  roots.push(home);
  const work = join(home, "work");
  await mkdir(work);
  const agentDir = join(home, ".omp/agent");
  const sessionsRoot = join(agentDir, "sessions");
  const store = await AgentStore.open(join(agentDir, "app/agents"));
  await store.save(agent("scout"), null);
  await store.save(agent("other"), null);
  const bookFile = join(store.folder, "chats.txt");
  const openBook = () =>
    ChatBook.open(bookFile, (problem) => {
      throw new Error(problem);
    });
  const book = await openBook();
  const fence = new AgentsFence({ store, book, home, sessionsRoot });
  // The temporary folder these tests lie in would name the folders of chats after itself.
  const sessions = new SessionFileStore({
    sessionsRoot,
    home,
    fenced: (bucket, chat) => fence.chat(bucket, chat),
  });
  let minute = 0;
  /** A chat's file in the folder of `where`'s chats; by itself it says it is what its name says. */
  const file = async (where: string, id: string, says: { id?: string; cwd?: string } = {}) => {
    const folder = sessions.bucketPath(where);
    await mkdir(folder, { recursive: true });
    minute += 1;
    const at = `2026-12-26T08:${String(minute).padStart(2, "0")}:00.000Z`;
    const path = join(folder, `${at.replace(/[:.]/g, "-")}_${id}.jsonl`);
    const lines = [
      { type: "session", version: 3, id: says.id ?? id, timestamp: at, cwd: says.cwd ?? where },
      {
        type: "message",
        id: `m-${id}`,
        parentId: null,
        timestamp: at,
        message: { role: "user", content: [{ type: "text", text: `Hello from ${where}` }] },
      },
    ];
    await writeFile(path, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    return path as SessionFilePath;
  };
  const listed = async () =>
    (await sessions.listSessions({})).sessions.map(({ id, cwd, sessionFile }) => ({
      id,
      cwd,
      sessionFile,
    }));
  const scout = store.homeOf("scout") as FolderPath;
  return { work, store, book, openBook, fence, sessions, file, listed, scout };
}

const MINE = ThreadId.parse("01a2ae91-81d2-770f-9245-6e92063aaaf3");
const JOB = ThreadId.parse("01a2ae91-81d2-770f-9245-000000000001");

// Agents work behind a wall that only Linux has.
const onLinux = describe.skipIf(process.platform === "win32");
onLinux("what the server believes of agents' chats", () => {
  test("a file an agent wrote in the name of the person's chat is no chat: not listed, not opened, not read", async () => {
    const { work, sessions, file, listed, scout } = await rig();
    const real = await file(work, MINE);
    const planted = await file(scout, MINE, { cwd: work });
    expect(await listed()).toEqual([{ id: MINE, cwd: work, sessionFile: real }]);
    expect(await sessions.resolveThread(MINE)).toEqual({ cwd: work, sessionFile: real });
    expect((await sessions.findSession(MINE))?.sessionFile).toBe(real);
    expect((await sessions.listFolders()).folders).toEqual([work]);
    await expect(sessions.readEntryWindow({ sessionFile: planted })).rejects.toThrow(
      "not in the list",
    );
    expect((await sessions.readEntryWindow({ sessionFile: real })).entries).toHaveLength(1);
  });

  test("an agent's chat works in its agent's folder, whatever its file says, and is itself or nothing", async () => {
    const { work, book, sessions, file, listed, scout } = await rig();
    book.add(JOB, "scout");
    const lies = await file(scout, JOB, { cwd: work });
    expect(await listed()).toEqual([{ id: JOB, cwd: scout, sessionFile: lies }]);
    expect(await sessions.resolveThread(JOB)).toEqual({ cwd: scout, sessionFile: lies });
    // Its folder is none of the person's: the menu of folders leaves it out.
    expect((await sessions.listFolders()).folders).toEqual([]);
    await file(scout, JOB, { id: MINE });
    expect((await listed()).map(({ id }) => id)).toEqual([JOB]);
    expect(await sessions.resolveThread(MINE)).toBeUndefined();
  });

  test("a chat's host is taken at its word only for a new chat, or its own, in its agent's folder", async () => {
    const { work, store, book, openBook, fence, sessions, file, scout } = await rig();
    const known = (threadId: ThreadId) => sessions.named(threadId);
    const own = await file(scout, JOB);
    const mine = await file(work, MINE);
    const says = (threadId: ThreadId, sessionFile: SessionFilePath, from = scout) =>
      fence.admit(from, { threadId, sessionFile }, known).then(
        () => "taken",
        (error: Error) => error.message,
      );
    const other = "The chat of scout belongs to a different chat, so it was not opened.";
    // The person's chat, by its id, by its file, and by both.
    expect(await says(MINE, own)).toBe(other);
    expect(await says(JOB, mine)).toBe(other);
    expect(await says(MINE, mine)).toBe(other);
    expect(await says(MINE, own.replace(JOB, MINE) as SessionFilePath)).toBe(other);
    expect(book.agentOf(MINE)).toBeUndefined();
    expect(await says(JOB, own)).toBe("taken");
    expect(await says(JOB, own)).toBe("taken");
    // Another agent's chat.
    const elsewhere = own.replace("-scout-", "-other-") as SessionFilePath;
    await expect(
      fence.admit(store.homeOf("other"), { threadId: JOB, sessionFile: elsewhere }, known),
    ).rejects.toThrow("belongs to a different chat");
    // The person's own hosts are not asked.
    expect(await says(MINE, mine, work as FolderPath)).toBe("taken");
    expect(book.agentOf(MINE)).toBeUndefined();
    // It is remembered for good.
    await book.written();
    expect((await openBook()).agentOf(JOB)).toBe("scout");

    const session = { id: JOB, cwd: scout, file: own };
    expect(() => fence.found(session)).not.toThrow();
    expect(() => fence.found({ ...session, id: MINE })).toThrow("belongs to a different chat");
    expect(() => fence.found({ ...session, file: mine })).toThrow("belongs to a different chat");
    expect(() => fence.found({ id: MINE, cwd: work, file: mine })).not.toThrow();
  });

  test("the first agent's chats are its own where the app's data lies behind a link", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const home = await mkdtemp(join(DATA, "fence-"));
    roots.push(home);
    await mkdir(join(home, "disk/app"), { recursive: true });
    await symlink(join(home, "disk"), join(home, "data"), "junction");
    // The server starts before there is any agent, and so any folder of agents.
    const store = await AgentStore.open(join(home, "data/app/agents"));
    const book = await ChatBook.open(join(home, "chats.txt"), () => undefined);
    const sessionsRoot = join(home, "sessions");
    const fence = new AgentsFence({ store, book, home, sessionsRoot });
    await store.save(agent("scout"), null);
    const scout = store.homeOf("scout");
    // omp names the folder of its chats after the folder the link leads to.
    const own = join(
      sessionBucketPath(scout, sessionsRoot, { home }),
      `2026-12-26T08-00-00-000Z_${JOB}.jsonl`,
    );
    expect(own).toContain("disk-app");
    expect(fence.chatsOf(AgentId.parse("scout"))).toBe(dirname(own));
    await fence.admit(scout, { threadId: JOB, sessionFile: own }, async () => false);
    expect(book.agentOf(JOB)).toBe("scout");
  });

  test("an agent's chat starts in its own folder only, and none does once its agent is gone", async () => {
    const { work, store, fence, file, scout } = await rig();
    const own = await file(scout, JOB);
    expect(fence.starting(scout, undefined)?.id).toBe("scout");
    expect(fence.starting(scout, own)?.id).toBe("scout");
    expect(fence.starting(work, await file(work, MINE))).toBeUndefined();
    expect(() => fence.starting(work, own)).toThrow("can continue only in that agent's folder");
    expect(() => fence.starting(store.homeOf("other"), own)).toThrow("only in that agent's folder");
    expect(() => fence.starting(join(scout, "copy"), undefined)).toThrow("deleted");
    // The wall is given to omp's program alone.
    expect(() => fence.starting(scout, undefined, "echo")).toThrow(
      "works with omp only. Start this chat in another folder",
    );
    expect(fence.starting(work, undefined, "echo")).toBeUndefined();
    await store.remove("scout");
    expect(() => fence.starting(scout, own)).toThrow(
      "You can read the chat, but it cannot continue",
    );
  });
});
