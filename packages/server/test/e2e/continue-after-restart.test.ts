/**
 * Chats that wait for their usage limit while the server's computer is restarted (`src/ports/A0/usage-resume.ts`): their
 * omps are gone with the server, and the next one opens each and goes on with it. On real omp and the fake model, whose
 * `usage_limit_after_job` refuses the turn a job's result starts once.
 */
import { afterEach, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ChatSessionPort, FolderPath, SessionFileStore, type ThreadId } from "@omp-app/contracts";
import { chatFiles } from "./tui-terminal";
import { crash, endServers, setup, until } from "./whole-server";

const realTest = Bun.env.OMP_APP_REAL_OMP === "1" ? test : test.skip;
afterEach(endServers, 90_000);

interface Kept {
  readonly version: number;
  readonly chats: Record<string, { readonly at: number; readonly folder: string }>;
  readonly paused: readonly string[];
}

realTest(
  "chats a usage limit stopped go on by themselves after the computer was restarted, but for one the reader had paused",
  async () => {
    const rig = await setup("60000");
    const folder = FolderPath.parse(rig.folder);
    const file = join(rig.appDataDir, "usage-resume.json");
    // Opened once: `Bun.file` goes by the length it saw at `exists()`, and cuts off a longer one put there meanwhile.
    const kept = async (): Promise<Kept> => {
      const text = await readFile(file, "utf8").catch(() => null);
      return text === null ? { version: 1, chats: {}, paused: [] } : JSON.parse(text);
    };

    const before = await rig.start();
    const chats = before.client.port(ChatSessionPort);
    const begun: ThreadId[] = [];
    for (const tag of ["one", "two", "paused"]) {
      const { threadId } = await chats.open({ folderPath: folder, start: "new" });
      begun.push(threadId);
      const text = `usage_limit_after_job ${tag}`;
      await chats.request({ threadId, method: "prompt", params: { text } });
    }
    await until(async () => Object.keys((await kept()).chats).length === begun.length, 60_000);
    const paused = begun[2] as ThreadId;
    await chats.request({ threadId: paused, method: "pause", params: {} });
    await until(async () => (await kept()).paused.length === 1, 10_000);

    await rig.stop(before);
    await crash(rig.folder);
    // It comes back once the limit is over.
    const marks = await kept();
    const over = Object.entries(marks.chats).map(([id, mark]) => [id, { ...mark, at: 0 }]);
    await Bun.write(file, JSON.stringify({ ...marks, chats: Object.fromEntries(over) }));
    const { client } = await rig.start();
    const store = client.port(SessionFileStore);
    const waiting = async () =>
      (await store.listContinuing({ folder })).chats.map(({ id }) => id).sort();
    await until(async () => (await waiting()).length > 0, 10_000);
    expect(await waiting()).toEqual([...begun].sort());

    await until(async () => (await waiting()).length === 0, 90_000);
    const answered = async (): Promise<string[]> => {
      const files = [...(await chatFiles(rig))];
      const texts = await Promise.all(
        files.map(async ([id, path]) => [id, await Bun.file(path).text()] as const),
      );
      return texts
        .filter(([, text]) => text.includes("Answered after the usage limit reset."))
        .map(([id]) => id)
        .sort();
    };
    const goOn = begun.filter((id) => id !== paused).sort();
    await until(async () => (await answered()).length >= goOn.length, 30_000);
    expect(await answered()).toEqual(goOn);
  },
  240_000,
);
