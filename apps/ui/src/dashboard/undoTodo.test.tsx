// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { beforeEach, expect, it, vi } from "vitest";
import { forgetLastSeen } from "../lastSeen";
import { testPage } from "../testPage";
import { TodoSection } from "./TodoSection";

vi.mock("../phone", () => ({ usePhone: () => false }));
beforeEach(forgetLastSeen);

it("a to-do's Undo is off from its press until the changes are read again: pressed twice, one change is undone", async () => {
  const change = (id: number, action: string) => ({
    id,
    itemId: "one",
    title: "Water the plants",
    action,
    author: { kind: "person" },
    at: 1,
  });
  let changes = [change(1, "remove")];
  let waits: PromiseWithResolvers<unknown> | null = null;
  const undone: number[] = [];
  const todos = {
    list: async () => ({ items: [], lists: ["To do"], revision: 1 }),
    history: async () => {
      const read = { changes };
      await waits?.promise;
      return read;
    },
    mirror: async () => ({ address: null, target: null, tokenSaved: false, lastWrite: null }),
    undo: async ({ change: id }: { change: number }) => {
      undone.push(id);
      changes = [change(2, "undo"), ...changes];
    },
  };
  const client = {
    connectionState: "open",
    port: () => todos,
    subscribe: () => new Promise(() => undefined),
    onOutage: () => () => undefined,
    onConnectionState: () => () => undefined,
    hasCapability: () => false,
    noteEvent: () => undefined,
  } as unknown as AppClient;
  const { page, now } = await testPage(<TodoSection client={client} />);
  await now(() => undefined);
  const undo = () =>
    [...page.querySelectorAll("button")].find((button) => button.textContent === "Undo");
  waits = Promise.withResolvers();
  await now(() => undo()?.click());
  await now(() => undo()?.click());
  expect(undone).toEqual([1]);
  await now(() => waits?.resolve(null));
  await now(() => undefined);
  await now(() => undo()?.click());
  expect(undone).toEqual([1, 2]);
});
