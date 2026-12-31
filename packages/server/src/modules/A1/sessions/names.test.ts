/** The chats a person can name (`SessionFileStore.names`): of every folder, with the names the lists show. */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { removeTree } from "../fs/remove-tree";
import { SessionFileStore } from "./index";

const WORKTREE_DATA = path.resolve(import.meta.dir, "../../../../../../.data");

test("names every folder's chats as the lists do, the latest first, one that omp moved once, no agent's", async () => {
  await mkdir(WORKTREE_DATA, { recursive: true });
  const root = await mkdtemp(path.join(WORKTREE_DATA, "names-"));
  try {
    const sessionsRoot = path.join(root, "sessions");
    const chat = async (
      folder: string,
      id: string,
      day: string,
      more: { title?: string; parentSession?: string; continuationOf?: string } = {},
    ): Promise<void> => {
      const at = `2026-11-${day}T00:00:00.000Z`;
      const file = path.join(sessionsRoot, folder, `2026-11-${day}T00-00-00-000Z_${id}.jsonl`);
      await mkdir(path.dirname(file), { recursive: true });
      const lines = [
        { type: "session", version: 3, id, timestamp: at, cwd: `/work/${folder}`, ...more },
        {
          type: "message",
          id: `${id}-0`,
          parentId: null,
          timestamp: at,
          message: { role: "user", content: [{ type: "text", text: `first words of ${id}` }] },
        },
      ];
      await writeFile(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    };
    await chat("-app", "named", "01", { title: "🧪 FLAKY: Fix flaky park tests" });
    await chat("-app", "moved", "02", { title: "Before its move" });
    await chat("-app", "copy", "03", {
      title: "After its move",
      parentSession: "moved",
      continuationOf: "moved",
    });
    await chat("-home", "unnamed", "04");
    await chat("-home", "agents-own", "05", { title: "A job" });
    const store = new SessionFileStore({
      sessionsRoot,
      home: path.join(root, "home"),
      tempRoot: path.join(root, "tmp"),
      appDataDir: path.join(root, "app"),
      // Its folder says that it is an agent's, whatever the file says.
      fenced: (_bucket, id) => (id === "agents-own" ? null : undefined),
    });
    expect((await store.names()).map(({ name }) => name)).toEqual([
      "first words of unnamed",
      "After its move",
      "Fix flaky park tests",
    ]);
  } finally {
    await removeTree(root);
  }
});
