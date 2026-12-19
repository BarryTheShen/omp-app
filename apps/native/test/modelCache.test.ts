/**
 * The models kept on the phone (`modelCache`): what a relaunch shows before the server answers, and when an open chat
 * reads them again by itself. Over a slow link the model menu stood empty with a spinner until the server answered.
 */
import { beforeEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import type { RoleModel } from "@omp-app/contracts/chat-host";

const files = new Map<string, string>();
class FakeFile {
  readonly key: string;
  constructor(parent: string, name: string) {
    this.key = `${parent}/${name}`;
  }
  get exists(): boolean {
    return files.has(this.key);
  }
  textSync(): string {
    return files.get(this.key) ?? "";
  }
  write(text: string): void {
    files.set(this.key, text);
  }
}
/** Not used here; Bun's module mocks reach every test file of the run, and the voice tests' code imports it. */
class FakeDirectory {}
mock.module("expo-file-system", () => ({
  Directory: FakeDirectory,
  File: FakeFile,
  Paths: { document: "documents" },
}));

const { forgetLoadedModelCache, keepModelsOf, modelCache } = await import("../src/modelCache");
const { ChatStore } = await import("../../ui/src/chat/store");
type Chat = Parameters<typeof keepModelsOf>[0];

const SERVER = "https://server.example";
const role = (name: string, modelId: string): RoleModel => ({
  role: name,
  provider: "openai",
  modelId,
  name: modelId,
  thinkingLevel: null,
});
const menu = { models: [{ provider: "openai", id: "gpt-6", name: "GPT-6" }], recent: [] };

/** A chat whose roles and menu reads are counted and answer `roles` and `menu`. */
function fakeChat(roles: readonly RoleModel[]) {
  const store = new ChatStore();
  const reads = { roles: 0, menu: 0 };
  const chat = {
    store,
    refreshRoles: async () => {
      reads.roles += 1;
      store.setRole(null, roles);
    },
    modelMenu: async () => {
      reads.menu += 1;
      return menu;
    },
  };
  return { chat: chat as unknown as Chat, store, reads };
}

/** A relaunch: the app's memory is gone, the phone's file stays. */
const relaunch = () => forgetLoadedModelCache();

beforeEach(() => {
  files.clear();
  relaunch();
  setSystemTime(new Date("2026-12-19T00:00:00Z"));
});

describe("models kept on the phone", () => {
  test("the roles a chat read show in the next launch's chat before the server answers", async () => {
    const first = fakeChat([role("default", "gpt-6"), role("smol", "gpt-6-mini")]);
    const kept = keepModelsOf(first.chat, SERVER);
    await first.chat.refreshRoles();
    kept.stop();

    relaunch();
    const next = fakeChat([]);
    keepModelsOf(next.chat, SERVER);
    expect(next.store.getSnapshot().roles.map((each) => each.role)).toEqual(["default", "smol"]);
    expect(next.reads.roles).toBe(0);
  });

  test("another server's roles are not shown", async () => {
    const first = fakeChat([role("default", "gpt-6")]);
    keepModelsOf(first.chat, SERVER);
    await first.chat.refreshRoles();

    relaunch();
    const other = fakeChat([]);
    keepModelsOf(other.chat, "https://other.example");
    expect(other.store.getSnapshot().roles).toEqual([]);
  });

  test("an open chat reads roles and menu again only when they were read over an hour ago", async () => {
    const first = fakeChat([role("default", "gpt-6")]);
    const kept = keepModelsOf(first.chat, SERVER);
    kept.warm();
    await Promise.resolve();
    expect(first.reads).toEqual({ roles: 1, menu: 1 });
    expect(modelCache(SERVER).menu()).toEqual(menu);

    setSystemTime(new Date("2026-12-19T00:59:00Z"));
    const soon = fakeChat([role("default", "gpt-6")]);
    keepModelsOf(soon.chat, SERVER).warm();
    expect(soon.reads).toEqual({ roles: 0, menu: 0 });

    setSystemTime(new Date("2026-12-19T01:01:00Z"));
    const later = fakeChat([role("default", "gpt-6")]);
    keepModelsOf(later.chat, SERVER).warm();
    expect(later.reads).toEqual({ roles: 1, menu: 1 });
  });

  test("a model's thinking levels are kept by model, and a chat with no model yet gets the last ones read", () => {
    const cache = modelCache(SERVER);
    expect(cache.levels(null)).toBeNull();
    cache.keepLevels("openai/gpt-6", ["off", "low", "high"]);
    cache.keepLevels("anthropic/opus", ["off", "high"]);

    relaunch();
    const again = modelCache(SERVER);
    expect(again.levels("openai/gpt-6")).toEqual(["off", "low", "high"]);
    expect(again.levels("other/model")).toBeNull();
    expect(again.levels(null)).toEqual(["off", "high"]);
  });

  test("an unreadable file shows nothing kept rather than failing the chat", () => {
    files.set("documents/model-cache.json", "{not json");
    const chat = fakeChat([]);
    keepModelsOf(chat.chat, SERVER);
    expect(chat.store.getSnapshot().roles).toEqual([]);
  });
});
