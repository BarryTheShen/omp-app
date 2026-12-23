import { type AppClient, LinkLost } from "@omp-app/client";
import { AppFailure } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { addTodo } from "./addTodo";

/** A server whose first answer the line takes away, whether it had `heard` the call or not. */
function server(heard: boolean, items: object[] = []) {
  let calls = 0;
  const port = {
    add: async ({ title, list }: { title: string; list: string }) => {
      calls += 1;
      const item = {
        id: `t${calls}`,
        title,
        list,
        createdAt: Date.now(),
        createdBy: { kind: "person" },
      };
      if (heard || calls > 1) items.push(item);
      if (calls === 1) throw new LinkLost("closed");
      return item;
    },
    list: async () => ({ items }),
  };
  return { items, client: { port: () => port } as unknown as AppClient };
}

test("a to-do whose answer the line lost is on the list once", async () => {
  for (const heard of [true, false]) {
    const { items, client } = server(heard);
    await addTodo(client, "milk", "To do");
    expect(items).toHaveLength(1);
  }
});

test("the same words from an agent, in another list or of an hour ago are other to-dos", async () => {
  const item = {
    title: "milk",
    list: "To do",
    createdAt: Date.now(),
    createdBy: { kind: "person" },
  };
  const { items, client } = server(false, [
    { ...item, createdBy: { kind: "chat" } },
    { ...item, list: "Shop" },
    { ...item, createdAt: Date.now() - 3_600_000 },
  ]);
  await addTodo(client, "milk", "To do");
  expect(items).toHaveLength(4);
});

test("a refusal stands at once", async () => {
  const port = {
    add: async () => {
      throw new AppFailure({
        code: "invalid_args",
        message: "The list is full.",
        retryable: false,
      });
    },
  };
  const client = { port: () => port } as unknown as AppClient;
  await expect(addTodo(client, "milk", "To do")).rejects.toThrow("full");
});
