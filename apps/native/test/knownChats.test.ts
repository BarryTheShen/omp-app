/** What the phone knows of the running chats between background checks (`knownChats`). */
import { expect, test } from "bun:test";
import type { RunningChat } from "@omp-app/contracts";
import "./fakeFiles";
import "./fakeReactNative";

const { isToldByPush, keepKnownChats, readKnownChats } = await import("../src/knownChats");
const { feedInbox, NOTHING_IN_FRONT } = await import("../src/inboxFeed");

const running = (state: RunningChat["state"]) =>
  [{ threadId: "c1", sessionFile: "/s/c1.jsonl", title: "Build", state }] as never as RunningChat[];
const nothing = { setWaiting: () => undefined, add: () => undefined };
/** A look at the running chats, by the app in front or by a check: the news of it. */
function look(state: RunningChat["state"]): string[] {
  const news: string[] = [];
  keepKnownChats(
    feedInbox(nothing, readKnownChats() ?? new Map(), running(state), NOTHING_IN_FRONT, (item) =>
      news.push(item.state),
    ),
  );
  return news;
}

test("a chat that ended while the app was in front is no news to the next check; one that ends later is", () => {
  look("working");
  expect(look("idle")).toEqual(["done"]);
  // The background check, hours later.
  expect(look("idle")).toEqual([]);
  look("working");
  expect(look("idle")).toEqual(["done"]);
});

test("a phone the server's own notifications reach is told nothing a second time by the check", () => {
  const listed = [{ device: "Chrome on Mac" }, { device: "iPhone" }];
  expect(isToldByPush(false, listed, false)).toBe(true);
  expect(isToldByPush(false, listed, true)).toBe(false);
  expect(isToldByPush(false, [], false)).toBe(false);
  expect(isToldByPush(true, [], false)).toBe(true);
});
