import { lightEntry } from "@omp-app/contracts";
import type { SessionEntry } from "@omp-app/contracts/chat";
import { expect, test } from "vitest";
import type { KnownAgent } from "./endedAgent";
import { modelOf } from "./helperFacts";

test("a helper's model is omp's word, else the last one its log names, else unknown", () => {
  const change = (id: string, model: string) => ({ type: "model_change", id, model });
  const reply = {
    type: "message",
    id: "e3",
    message: { role: "assistant", content: [], provider: "a", model: "two" },
  };
  // As a log is read: its replies come without their model.
  const log = [change("e1", "a/one"), change("e2", "a/two:high"), reply].map((entry) =>
    lightEntry(entry as never),
  ) as unknown as SessionEntry[];
  expect(modelOf(undefined, log)).toBe("a/two:high");
  expect(modelOf(undefined, log.slice(2))).toBeNull();
  const works = { id: "A", progress: { resolvedModel: "b/three" } } as KnownAgent;
  expect(modelOf(works, log)).toBe("b/three");
  const level = { type: "thinking_level_change", id: "e4", thinkingLevel: "low" };
  const pis = [change("e1", "a/one"), level] as unknown as SessionEntry[];
  expect(modelOf(undefined, pis)).toBe("a/one:low");
  expect(modelOf(undefined, [...log, ...pis.slice(1)])).toBe("a/two:high");
});
