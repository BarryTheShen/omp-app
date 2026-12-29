/**
 * The models kept on the phone (`modelCache`): what a relaunch shows before the server answers, and when an open chat
 * reads them again by itself. Over a slow link the model menu stood empty with a spinner until the server answered.
 */
import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import type { RoleModel } from "@omp-app/contracts/chat-host";
import { files } from "./fakeFiles";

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

/** A chat whose roles and menu reads are counted and answer `roles` and `menu`; `harness`: another program than omp's. */
function fakeChat(roles: readonly RoleModel[], harness?: string) {
  const store = new ChatStore();
  const reads = { roles: 0, menu: 0 };
  const chat = {
    store,
    harness,
    can: () => harness === undefined,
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

// The clock goes back to real time for the files after this one (bundleUpdates' throttle reads it).
afterAll(() => setSystemTime());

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

  test("a chat of another program shows none of omp's roles, reads no menu ahead, and its menu is kept apart", async () => {
    const omps = fakeChat([role("default", "gpt-6"), role("smol", "gpt-6-mini")]);
    keepModelsOf(omps.chat, SERVER);
    await omps.chat.refreshRoles();
    modelCache(SERVER).keepMenu(menu);

    setSystemTime(new Date("2026-12-20T00:00:00Z"));
    relaunch();
    const other = fakeChat([], "echo");
    keepModelsOf(other.chat, SERVER).warm();
    expect(other.store.getSnapshot().roles).toEqual([]);
    expect(other.reads).toEqual({ roles: 0, menu: 0 });
    expect(modelCache(SERVER).menu("echo")).toBeNull();
    const its = { models: [{ provider: "echo", id: "echo", name: "Echo" }], recent: [] };
    modelCache(SERVER).keepMenu(its, "echo");
    relaunch();
    expect([modelCache(SERVER).menu("echo"), modelCache(SERVER).menu()]).toEqual([its, menu]);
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

  test("an answer that is what is kept writes nothing, but for its time now and then", () => {
    const cache = modelCache(SERVER);
    cache.keepMenu(menu);
    const file = "documents/model-cache.json";
    files.set(file, "untouched");
    setSystemTime(new Date("2026-12-19T00:05:00Z"));
    cache.keepMenu(structuredClone(menu));
    expect(files.get(file)).toBe("untouched");
    setSystemTime(new Date("2026-12-19T00:30:00Z"));
    cache.keepMenu(structuredClone(menu));
    expect(files.get(file)).toContain("GPT-6");
    // Read half an hour in, so an hour after the first answer it is still current.
    setSystemTime(new Date("2026-12-19T01:10:00Z"));
    expect(cache.freshWithin(3_600_000)).toBe(true);
    cache.keepMenu({ ...menu, recent: ["openai/gpt-6"] });
    expect(files.get(file)).toContain("openai/gpt-6");
  });

  test("a new chat of omp's does not begin with the levels another program knows, nor the other way round", () => {
    const cache = modelCache(SERVER);
    cache.keepLevels("openai/gpt-6", ["off", "low", "high"]);
    cache.keepLevels("openai/gpt-6", ["minimal"], "echo");
    expect([cache.levels(null), cache.levels("openai/gpt-6")]).toEqual([
      ["off", "low", "high"],
      ["off", "low", "high"],
    ]);
    expect([cache.levels(null, "echo"), cache.levels("openai/gpt-6", "echo")]).toEqual([
      ["minimal"],
      ["minimal"],
    ]);
  });

  test("an unreadable file shows nothing kept rather than failing the chat", () => {
    files.set("documents/model-cache.json", "{not json");
    const chat = fakeChat([]);
    keepModelsOf(chat.chat, SERVER);
    expect(chat.store.getSnapshot().roles).toEqual([]);
  });

  test("a new chat's line is the last new chat's until it has its own; a chat never shown has none", () => {
    modelCache(SERVER).keepChip(null, "GPT-6 · high");
    relaunch();
    const cache = modelCache(SERVER);
    expect(cache.chip(null, true)).toBe("GPT-6 · high");
    // It got its id, and what it runs is not known yet.
    expect(cache.chip("t1", true)).toBe("GPT-6 · high");
    expect(cache.chip("t2", false)).toBeNull();
    cache.keepChip("t1", "GPT-6 mini · low");
    expect(cache.chip("t1", true)).toBe("GPT-6 mini · low");
  });
});
