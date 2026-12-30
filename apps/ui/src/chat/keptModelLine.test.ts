import { expect, test, vi } from "vitest";
import { keepModelLine, keptModelLine, type ModelLine } from "./keptModelLine";

test("a new chat's line is the last new chat's until it has its own; a chat never shown has none", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
  });
  const line = (name: string): ModelLine => ({
    model: { provider: "openai", id: name, name },
    role: null,
    thinkingLevel: "high",
  });
  keepModelLine(null, line("GPT-6"));
  expect(keptModelLine(null, true)).toEqual(line("GPT-6"));
  // It got its id, and what it runs is not known yet.
  expect(keptModelLine("t1", true)).toEqual(line("GPT-6"));
  expect(keptModelLine("t2", false)).toBeNull();
  keepModelLine("t1", line("GPT-6 mini"));
  expect(keptModelLine("t1", true)).toEqual(line("GPT-6 mini"));
  vi.unstubAllGlobals();
});
