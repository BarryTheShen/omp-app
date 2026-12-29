import { afterEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NewChats } from "@omp-app/contracts";
import { removeTree } from "../fs/remove-tree";
import { NewChatStoreService } from "./store";

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await removeTree(dir);
});

test("what new chats begin on is kept over a restart, and the open apps hear a change", async () => {
  const dir = await mkdtemp(join(tmpdir(), "new-chats-"));
  made.push(dir);
  const store = new NewChatStoreService(dir);
  expect(await store.read()).toEqual({ harness: null });
  const heard: NewChats[] = [];
  store.subscribe((now) => heard.push(now));
  await store.set({ harness: "echo" });
  expect(heard).toEqual([{ harness: "echo" }]);
  expect(await new NewChatStoreService(dir).read()).toEqual({ harness: "echo" });
  await store.set({ harness: null });
  expect(await store.read()).toEqual({ harness: null });
});
