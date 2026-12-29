// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { ReactNode } from "react";
import { expect, it } from "vitest";
import { testPage } from "../testPage";
import { useOpenQuestions } from "./openQuestions";
import { useTasks } from "./tasks";

/** A server whose list changed once: both readings are on their way, and the test answers them. */
function reading<List>() {
  const answers: ((list: List) => void)[] = [];
  let changed = (): void => undefined;
  const client = {
    harnesses: [],
    noteEvent: () => undefined,
    onOutage: () => () => undefined,
    port: () => ({ list: () => new Promise((answer) => answers.push(answer)) }),
    subscribe: async () => ({
      onEvent: (listener: () => void) => {
        changed = listener;
        return () => undefined;
      },
    }),
  } as unknown as AppClient;
  return { client, answers, change: () => changed() };
}

it("a task that is gone is not back when an older reading answers last", async () => {
  const { client, answers, change } = reading<{ tasks: object[] }>();
  const Tasks = (): ReactNode => useTasks(client).tasks?.map(({ id }) => id);
  const { page, now } = await testPage(<Tasks />);
  await now(change);
  await now(() => answers[1]?.({ tasks: [{ id: "left" }] }));
  await now(() => answers[0]?.({ tasks: [{ id: "sent" }, { id: "left" }] }));
  expect(page.textContent).toBe("left");
});

it("an answered question is not back when an older reading answers last", async () => {
  const { client, answers, change } = reading<{ chats: object[] }>();
  const Chats = (): ReactNode => useOpenQuestions(client).chats?.map(({ threadId }) => threadId);
  const { page, now } = await testPage(<Chats />);
  await now(change);
  await now(() => answers[1]?.({ chats: [{ threadId: "waits" }] }));
  await now(() => answers[0]?.({ chats: [{ threadId: "answered" }, { threadId: "waits" }] }));
  expect(page.textContent).toBe("waits");
});
