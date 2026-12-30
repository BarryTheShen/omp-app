/** How many questions wait (`chatAsks.ts`), as the buttons to them say before the questions themselves are read. */
import "./oneReact";
import { afterAll, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import type { ThreadId, WorkThreadSummary } from "@omp-app/contracts";
import { act, createElement } from "react";
import "./fakeFiles";
import "./fakeReactNative";
import { openPage } from "./wholeList";

const { useChatAsks } = await import("../src/chatAsks");
const page = openPage();
afterAll(page.close);

const thread = (id: string, owner: string, unanswered: number) =>
  ({
    id,
    owner,
    unanswered,
    state: "open",
    title: id,
    updatedAt: 1,
  }) as unknown as WorkThreadSummary;

/** A server whose threads are listed, with nothing more read of them. */
const client = {
  port: () => ({
    list: async () => ({
      threads: [thread("a", "chat-a", 2), thread("b", "chat-b", 1), thread("c", "chat-b", 0)],
      mainChat: null,
      chats: [],
    }),
  }),
  subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
  onOutage: () => () => undefined,
  onConnectionState: () => () => undefined,
  connectionState: "open",
  hasCapability: (key: string) => key === "host.threads-waiting",
} as unknown as AppClient;

test("the threads alone tell how many questions wait, in one chat and in every chat", async () => {
  // @ts-expect-error react-dom carries no types here.
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.createElement("div"));
  const told: unknown[] = [];
  const Buttons = () => {
    const one = useChatAsks(client, () => "chat-b" as ThreadId);
    const none = useChatAsks(client, () => null);
    const every = useChatAsks(client, "every");
    told.push([one?.decide, none, every?.decide]);
    return null;
  };
  await act(async () => root.render(createElement(Buttons)));
  expect(told.at(-1)).toEqual([1, null, 3]);
  await act(async () => root.unmount());
});
