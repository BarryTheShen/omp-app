/** A chat's own menu: the mark of the agent that takes the feature requests. */
import "./fakeReactNative";
import { expect, test } from "bun:test";
import type { ChatRow } from "../src/chatRows";
import type { ChatList } from "../src/useChatList";

const { chatActions } = await import("../src/chatActions");

const row = (requests: boolean | undefined): ChatRow => ({
  id: "net" as never,
  title: "The network",
  updatedAt: null,
  running: false,
  pinned: false,
  persistent: true,
  toAll: true,
  requests,
  mark: null,
  elsewhere: null,
  file: null,
});

test("an agent's menu says whether it takes the feature requests, under the messages to all, and changes it", () => {
  const taken: unknown[] = [];
  const list = {
    canMove: true,
    canToAll: true,
    takeRequests: async (...args: unknown[]) => void taken.push(args),
  } as unknown as ChatList;
  const menu = (requests: boolean | undefined) =>
    chatActions(row(requests), list, (_what, action) => void action(), null);
  const labels = (requests: boolean | undefined) => menu(requests).map(({ label }) => label);

  expect(labels(false).slice(1, 3)).toEqual([
    "✓ May message everyone",
    "Receives feature requests",
  ]);
  expect(labels(true)[2]).toBe("✓ Receives feature requests");
  // A server from before says nothing of it.
  expect(labels(undefined).some((label) => label.includes("feature requests"))).toBe(false);
  menu(false)[2]?.act();
  menu(true)[2]?.act();
  expect(taken).toEqual([
    ["net", true],
    ["net", false],
  ]);
});
