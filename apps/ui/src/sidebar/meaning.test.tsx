// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { expect, it, vi } from "vitest";
import { harnessOf } from "../chat/harness";
import { testPage } from "../testPage";
import { useMeaningSearch } from "./meaning";

it("a chat found by meaning is known as its program's before it is opened", async () => {
  const asked: unknown[] = [];
  const client = {
    harnesses: [{ id: "omp" }, { id: "pi" }],
    port: () => ({
      state: async () => ({ settings: { enabled: true } }),
      search: async (args: unknown) => {
        asked.push(args);
        return { matches: [{ threadId: "found-omp" }, { threadId: "found-pi", harness: "pi" }] };
      },
    }),
  } as unknown as AppClient;
  let kind = "";
  const Search = () => {
    kind = useMeaningSearch(client, "roof").kind;
    return null;
  };
  await testPage(<Search />);
  await vi.waitFor(() => expect(kind).toBe("found"));
  expect(asked).toEqual([{ query: "roof", limit: 20, harnesses: true }]);
  expect([harnessOf("found-omp"), harnessOf("found-pi")]).toEqual([undefined, "pi"]);
});
