// The Qt app's Models dialog logic (`qml/hub.mjs`) answers as the web app's (`apps/ui/src/models/hub.ts`) on the same
// hubs, roles and models: its cases (`hub.test.ts` there) and more.
import { describe, expect, test } from "bun:test";
import * as web from "../../ui/src/models/hub";
import * as qt from "../qml/hub.mjs";

// biome-ignore lint/suspicious/noExplicitAny: the hub's shapes come from the contracts, the web's tests build them loosely
type Any = any;

function role(patch: Any): Any {
  return {
    tag: patch.role.toUpperCase(),
    name: patch.role,
    section: "chat",
    value: null,
    provenance: "default",
    model: null,
    thinkingLevel: null,
    autoSelected: false,
    fallbacks: [],
    ...patch,
  };
}

function model(patch: Any): Any {
  return {
    provider: "fake",
    name: patch.modelId,
    contextWindow: 200_000,
    reasoning: true,
    thinkingLevels: ["inherit", "off", "auto", "low", "medium", "high"],
    roles: ["default", "smol", "slow"],
    kind: "chat",
    ...patch,
  };
}

const fable = { provider: "fake", modelId: "claude-fable-5", name: "Claude Fable 5" };
const models = [
  model({ modelId: "claude-fable-5", name: "Claude Fable 5" }),
  model({ modelId: "claude-3-haiku-20240307", name: "Claude Haiku 3" }),
  model({ modelId: "painter", name: "Painter", roles: ["image"], kind: "image", provider: "art" }),
  model({ modelId: "speaker", name: "Speaker", roles: ["tts"], kind: "tts", provider: "art" }),
  model({ modelId: "plain", reasoning: false, thinkingLevels: [] }),
  model({ modelId: "no-high", thinkingLevels: ["inherit", "off", "low"] }),
];
const hub: Any = {
  storage: "global",
  current: null,
  roles: [role({ role: "default" }), role({ role: "image", section: "kind" })],
  models,
  recent: ["art/painter", "fake/claude-fable-5", "gone/model"],
  presets: { names: [], active: null },
};
const roles = [
  role({ role: "smol", model: fable, thinkingLevel: "high", value: "fake/claude-fable-5:high" }),
  role({ role: "slow", model: fable, thinkingLevel: "high", autoSelected: true }),
  role({ role: "plan" }),
  role({ role: "image", section: "kind" }),
];

describe("the Models dialog's logic, as the web's", () => {
  test("the level an assignment keeps, and a role's model in words", () => {
    for (const each of roles) {
      expect(qt.roleValueText(each)).toBe(web.roleValueText(each));
      for (const tag of [each.tag, each.name.toUpperCase()])
        expect(qt.roleTag({ ...each, tag })).toBe(web.roleTag({ ...each, tag }));
      for (const target of models)
        expect(qt.assignLevel(each, target)).toBe(web.assignLevel(each, target));
    }
    expect(qt.assignLevel(roles[0], models[0])).toBe("high");
    expect(qt.roleValueText(roles[1])).toBe("auto → fake/claude-fable-5");
  });

  test("the models a role takes and a list holds, with a search", () => {
    const lists = [
      { kind: "recent" },
      { kind: "all" },
      { kind: "provider", id: "art" },
      { kind: "provider", id: "none" },
    ];
    for (const query of ["", "haiku", "HAIKU fake/", "haiku fable", "art/"]) {
      for (const name of ["default", "image", "tts", "nothing"])
        expect(qt.modelsFor(hub, name, query)).toEqual(web.modelsFor(hub, name, query) as Any);
      for (const list of lists)
        for (const kind of ["all", "chat", "image", "video"])
          expect(qt.modelsIn(hub, list, kind, query)).toEqual(
            web.modelsIn(hub, list as Any, kind, query) as Any,
          );
    }
    expect(
      qt.modelsIn(hub, { kind: "recent" }, "all", "").map((each: Any) => each.modelId),
    ).toEqual(["painter", "claude-fable-5"]);
  });

  test("the kinds, the role groups and a context window", () => {
    expect(qt.KIND_LABELS).toEqual(web.KIND_LABELS);
    expect(qt.kindsIn(models)).toEqual(web.kindsIn(models) as Any);
    expect(qt.kindsIn(models)).toEqual(["chat", "image", "tts"]);
    for (const each of [hub, { ...hub, roles: [role({ role: "default" })] }, { ...hub, roles: [] }])
      expect(qt.roleGroups(each)).toEqual(web.roleGroups(each) as Any);
    for (const tokens of [200_000, 1_048_576, 1_500_000, 999, 0, -1, null])
      expect(qt.windowText(tokens)).toBe(web.windowText(tokens));
    // omp's names for presets and roles (the web's OMP_NAME in ModelHub.tsx).
    expect(["fast", "my-role_2", "A"].map(qt.ompName)).toEqual([true, true, true]);
    expect(["", "2fast", "-x", "has space", "dot.ted"].map(qt.ompName)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  // The web's ModelHub.tsx keeps these beside its components (selectorName, Fallbacks, tokenText, compactionWords):
  // its words are written out here.
  test("fallbacks: a selector in words, the candidates and a move", () => {
    expect(qt.selectorName("fake/claude-fable-5", hub)).toBe("Claude Fable 5");
    expect(qt.selectorName("fake/claude-fable-5:low", hub)).toBe("Claude Fable 5 · low");
    expect(qt.selectorName("fake/claude-fable-5:weird", hub)).toBe("fake/claude-fable-5:weird");
    expect(qt.selectorName("gone/model:high", hub)).toBe("gone/model:high");
    const smol = { ...roles[0], fallbacks: ["fake/no-high"] };
    expect(qt.fallbackCandidates(hub, smol).map((each: Any) => each.modelId)).toEqual([
      "claude-3-haiku-20240307",
      "plain",
    ]);
    expect(qt.moveFallback(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(qt.moveFallback(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
  });

  test("a token count and where a model compacts", () => {
    for (const tokens of [
      0, 7, 999, 1000, 1234, 99_950, 340_000, 999_999, 1_048_576, 1_050_000, 2_000_000_000,
    ])
      expect(qt.tokenText(tokens)).toBe(
        tokens.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 2 }),
      );
    const fable5 = models[0];
    const point = (patch: Any): Any => ({
      tokens: 340_000,
      basis: "85% of 400K base",
      source: "global",
      draft: null,
      ...patch,
    });
    expect(qt.compactionWords(fable5, point({}))).toBe(
      "Compacts at 340K · 85% of 400K base (omp's compaction setting)",
    );
    expect(qt.compactionWords(fable5, point({ basis: null, source: "fake/claude-fable-5" }))).toBe(
      "Compacts at 340K (its own limit)",
    );
    expect(qt.compactionWords(fable5, point({ tokens: null, source: "default" }))).toBe(
      "Auto-compaction is off (omp's default)",
    );
    expect(
      qt.compactionWords(
        { ...fable5, contextWindow: null },
        point({ tokens: null, source: "claude-*" }),
      ),
    ).toBe("Its window is unknown, so omp does not compact it by itself (the limit for claude-*)");
  });
});
