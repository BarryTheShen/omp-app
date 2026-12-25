import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { AccessStore } from "./store";

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) {
    await chmod(folder, 0o700);
    await removeTree(folder);
  }
});
const keys = {
  identityKey: Buffer.alloc(32, 7).toString("base64url") as never,
  hostKey:
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl" as never,
};

async function opened(): Promise<{ folder: string; store: AccessStore }> {
  const folder = await mkdtemp(join(tmpdir(), "omp-app-access-store-"));
  folders.push(folder);
  return { folder, store: await AccessStore.open({ folder }) };
}

test("machines a newer version wrote are read without what is new, and one that cannot be read loses itself alone", async () => {
  const { folder, store } = await opened();
  await store.enroll({ alias: "laptop" as never, ...keys });
  const saved = JSON.parse(await readFile(store.filePath, "utf8"));
  saved.machines[0].colour = "blue";
  saved.machines.push({ ...saved.machines[0], id: "am_other", alias: 7 });
  await writeFile(store.filePath, JSON.stringify(saved));
  expect((await AccessStore.open({ folder })).list().map((machine) => machine.alias)).toEqual([
    "laptop" as never,
  ]);
});

test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a machine removed while nothing can be saved is told at once all the same",
  async () => {
    const { folder, store } = await opened();
    const enrolled = await store.enroll({ alias: "laptop" as never, ...keys });
    if (enrolled.status !== "enrolled") throw new Error(enrolled.status);
    const removed: string[] = [];
    store.onRemoved((id) => removed.push(id));
    await chmod(folder, 0o500);
    await expect(store.remove(enrolled.machine.id)).rejects.toThrow();
    expect(removed).toEqual([enrolled.machine.id]);
  },
);
