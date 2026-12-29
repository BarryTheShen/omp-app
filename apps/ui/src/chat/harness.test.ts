import type { AppClient } from "@omp-app/client";
import type { HarnessInfo } from "@omp-app/contracts";
import { CHAT_HOST_METHODS } from "@omp-app/contracts/chat-host";
import { describe, expect, test } from "vitest";
import { firstPageArgs, listArgs } from "../sidebar/listArgs";
import { harnessOf, LACKS_NOTHING, lacksOf, noteHarnesses } from "./harness";

const OMP: HarnessInfo = { id: "omp", name: "omp", version: "19.8.14" };
const OTHER: HarnessInfo = { id: "echo", name: "Echo", version: null, methods: ["prompt"] };

describe("what a chat lacks", () => {
  test("is each feature whose method its program does not answer, and what it would have to name", () => {
    expect(LACKS_NOTHING.size).toBe(0);
    // A program that answers every method there is has not said that it reads limits, secrets and to-dos.
    const unsaid = ["limits", "secrets", "todos", "accounts"];
    expect([...lacksOf(CHAT_HOST_METHODS)]).toEqual(unsaid);
    const lacks = lacksOf(CHAT_HOST_METHODS.filter((method) => method !== "bash"));
    expect([...lacks]).toEqual([...unsaid, "shell"]);
    // An older program of the same harness answers fewer.
    expect(lacksOf([]).size).toBeGreaterThan(lacks.size);
  });

  test("is not what its program names, whatever else that names", () => {
    const named = ["typed", "todos", "secrets", "accounts"];
    expect([...lacksOf(CHAT_HOST_METHODS, named)]).toEqual(["limits"]);
  });
});

describe("whose chat it is", () => {
  test("is what the last answer said: one without a name is omp's", () => {
    noteHarnesses([{ id: "a", harness: "echo" }, { id: "b" }]);
    expect(["a", "b", "never named", null].map(harnessOf)).toEqual([
      "echo",
      undefined,
      undefined,
      undefined,
    ]);
    noteHarnesses([{ id: "a" }]);
    expect(harnessOf("a")).toBeUndefined();
  });
});

describe("a list's asks", () => {
  const server = (harnesses: HarnessInfo[], can: string[] = []) =>
    ({ harnesses, hasCapability: (key: string) => can.includes(key) }) as unknown as AppClient;

  test("have others' chats named where the server runs any, and are as before where it runs omp alone", () => {
    for (const omps of [[], [OMP]]) {
      expect(listArgs(server(omps))).toEqual({});
      expect(firstPageArgs(server(omps, ["host.sessions-without-subagents"]))).toEqual({
        withoutSubagents: true,
      });
    }
    expect(listArgs(server([OMP, OTHER]))).toEqual({ harnesses: true });
    expect(firstPageArgs(server([OMP, OTHER], ["host.sessions-without-subagents"]))).toEqual({
      withoutSubagents: true,
      harnesses: true,
    });
  });
});
