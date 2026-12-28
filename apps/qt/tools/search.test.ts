// The Qt app's Search engines logic (`qml/search.mjs`) answers as the web app's (`apps/ui/src/models/search.ts`) on
// every kind of engine; the words the web keeps beside its component (`SearchEngines.tsx`) are written out here.
import { describe, expect, test } from "bun:test";
import * as web from "../../ui/src/models/search";
import * as qt from "../qml/search.mjs";

// biome-ignore lint/suspicious/noExplicitAny: the engines' shapes come from the contracts, built loosely here
type Any = any;

function engine(patch: Any): Any {
  return {
    name: patch.id,
    access: "key",
    keyProvider: patch.id,
    savedKeys: 0,
    ready: false,
    whenPicked: false,
    sharedWithModels: false,
    ...patch,
  };
}

// Every access, key source, readiness and naming, as omp can report them.
const engines: Any[] = [];
for (const access of ["key", "sign_in", "none"])
  for (const key of [
    undefined,
    { from: "saved" },
    { from: "signed_in" },
    { from: "environment" },
    { from: "environment", envVar: "TINYFISH_API_KEY" },
    { from: "config" },
    { from: "runtime" },
  ])
    for (const ready of [false, true])
      for (const whenPicked of [false, true])
        for (const keyProviderName of [undefined, "Kimi Code"])
          for (const id of ["tinyfish", "searxng"])
            engines.push(
              engine({
                id,
                name: id === "searxng" ? "SearXNG" : "TinyFish",
                access,
                ready,
                whenPicked,
                ...(key === undefined ? {} : { key }),
                ...(keyProviderName === undefined ? {} : { keyProviderName }),
              }),
            );

describe("the Search engines logic, as the web's", () => {
  test("each engine's standing, key words and keyless note", () => {
    for (const each of engines) {
      expect(qt.standingOf(each)).toBe(web.standingOf(each));
      expect(qt.keyWords(each)).toBe(web.keyWords(each));
      expect(qt.keylessNote(each)).toBe(web.keylessNote(each));
    }
    expect(qt.STANDING_TITLES).toEqual(web.STANDING_TITLES);
  });

  test("the groups for a search, and a test search in words", () => {
    const some = [
      engine({ id: "brave", name: "Brave", ready: true, key: { from: "saved" } }),
      engine({ id: "keenable", name: "Keenable", whenPicked: true }),
      engine({ id: "tinyfish", name: "TinyFish" }),
      engine({ id: "searxng", name: "SearXNG", access: "none" }),
      engine({ id: "duckduckgo", name: "DuckDuckGo", access: "none", ready: true }),
    ];
    for (const query of ["", "brave", "KEEN", "s", "fish tiny", "nothing"])
      expect(qt.engineGroups(some, query)).toEqual(web.engineGroups(some, query) as Any);
    for (const result of [
      { ok: true, results: 1, ms: 840 },
      { ok: true, results: 7, ms: 1234 },
      { ok: true, results: 0, ms: 50 },
      { ok: false, message: "401 Unauthorized", ms: 300 },
    ])
      expect(qt.testWords(result)).toBe(web.testWords(result as Any));
  });

  test("where a key not stored in omp comes from (the web's otherKeyWords)", () => {
    expect(qt.otherKeyWords(engine({ id: "a" }))).toBeNull();
    expect(qt.otherKeyWords(engine({ id: "a", key: { from: "saved" } }))).toBeNull();
    expect(
      qt.otherKeyWords(engine({ id: "a", key: { from: "environment", envVar: "A_KEY" } })),
    ).toBe("Its key comes from A_KEY. A key saved here is used instead.");
    expect(qt.otherKeyWords(engine({ id: "a", key: { from: "environment" } }))).toBe(
      "Its key comes from the server's environment. A key saved here is used instead.",
    );
    expect(qt.otherKeyWords(engine({ id: "a", key: { from: "config" } }))).toBe(
      "Its key comes from omp's models.yml, which omp uses before a key saved here.",
    );
    expect(qt.otherKeyWords(engine({ id: "a", key: { from: "runtime" } }))).toBe(
      "Its key comes from the key omp was started with (--api-key), which omp uses before a key saved here.",
    );
    expect(qt.otherKeyWords(engine({ id: "a", key: { from: "signed_in" } }))).toBe(
      "omp uses the sign-in before a key saved here.",
    );
  });

  test("the chat models that search, and a move in the order", () => {
    const model = (provider: string, modelId: string, roles: string[]) => ({
      provider,
      modelId,
      name: modelId,
      roles,
    });
    const hub = {
      models: [
        model("web", "brave", ["web"]),
        model("openai", "gpt-search", ["web", "default"]),
        model("openai", "gpt-chat", ["default"]),
      ],
    };
    const some = [engine({ id: "brave", name: "Brave" })];
    expect(qt.searchingModels(hub, "web", some, "").map((each: Any) => each.modelId)).toEqual([
      "gpt-search",
    ]);
    expect(qt.searchingModels(hub, "web", some, "nothing")).toEqual([]);
    expect(qt.moveInOrder(["a", "b", "c"], "c", -1)).toEqual(["a", "c", "b"]);
    expect(qt.moveInOrder(["a", "b", "c"], "a", -1)).toBeNull();
    expect(qt.moveInOrder(["a", "b", "c"], "x", 1)).toBeNull();
  });
});
