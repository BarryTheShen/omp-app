/** The ＋ sheet's model menu: recent models first in omp's order, then each provider's; a search narrows both. */
import { describe, expect, test } from "bun:test";
import { modelSections } from "../src/modelMenu";

const models = [
  { provider: "anthropic", id: "claude-opus-5-5", name: "Claude Opus 5.5" },
  { provider: "anthropic", id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
  { provider: "openai", id: "gpt-6-luna", name: "GPT-6 Luna" },
];

describe("the model menu", () => {
  test("lists the recent models first, in omp's order, then each provider's models", () => {
    const sections = modelSections(models, ["openai/gpt-6-luna", "anthropic/claude-opus-5-5"], "");
    expect(
      sections.map((section) => [section.title, section.data.map((model) => model.id)]),
    ).toEqual([
      ["Recent", ["gpt-6-luna", "claude-opus-5-5"]],
      ["anthropic", ["claude-opus-5-5", "claude-haiku-5-5"]],
      ["openai", ["gpt-6-luna"]],
    ]);
  });

  test("a search keeps the models whose name, provider or id holds every word, and drops empty sections", () => {
    const sections = modelSections(models, ["openai/gpt-6-luna"], "claude haiku");
    expect(
      sections.map((section) => [section.title, section.data.map((model) => model.id)]),
    ).toEqual([["anthropic", ["claude-haiku-5-5"]]]);
  });

  test("a recent model omp no longer offers is left out", () => {
    const sections = modelSections(models, ["gone/old-model"], "");
    expect(sections[0]?.title).toBe("anthropic");
  });
});
