import type { AppClient } from "@omp-app/client";
import type { FolderPath, ThreadId } from "@omp-app/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deliverUnsent, type LeftIn } from "./deliverUnsent";
import { keepDraftsIn } from "./drafts";
import { fakeKeeper } from "./fakeKeeper";
import { sendingHere } from "./sendingHere";
import { newChatHome, threadHome, type UnsentMessage, unsentMessages } from "./unsent";

const message = (sendId: string, at: number): UnsentMessage => ({
  sendId,
  at,
  text: "look at the logs",
  mode: "auto",
  images: [],
  folder: "/srv/project" as FolderPath,
});
const quiet = { callsWaiting: 0, quietMs: () => 60_000 } as unknown as AppClient;

beforeEach(() => {
  vi.useFakeTimers();
  const kept = new Map<string, string>();
  keepDraftsIn(fakeKeeper(kept));
});
afterEach(() => vi.useRealTimers());

test("a message sent just before the app was closed goes too, though the start looked too soon for it", async () => {
  unsentMessages.keep(newChatHome("phone"), message("send-1", Date.now() - 5_000));
  const opened: LeftIn[] = [];
  const stop = deliverUnsent(quiet, (left) => {
    opened.push(left);
    return {
      open: async () => undefined,
      isGone: false,
      whenSent: async () => unsentMessages.drop("send-1"),
      dispose: async () => undefined,
    };
  });
  // Another window of the browser may be sending it still.
  await vi.advanceTimersByTimeAsync(30_000);
  expect(opened).toEqual([]);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(opened).toEqual([{ folder: "/srv/project", key: "phone" }]);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(opened).toHaveLength(1);
  stop();
});

test("a new chat's message another window sends for longer than a minute is left to it", async () => {
  unsentMessages.keep(newChatHome("other"), message("send-3", Date.now()));
  const through = sendingHere("send-3");
  const opened: LeftIn[] = [];
  const stop = deliverUnsent(quiet, (left) => {
    opened.push(left);
    return {
      open: async () => undefined,
      isGone: false,
      whenSent: async () => unsentMessages.drop("send-3"),
      dispose: async () => undefined,
    };
  });
  await vi.advanceTimersByTimeAsync(150_000);
  expect(opened).toEqual([]);
  // That window is gone.
  through();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(opened).toHaveLength(1);
  stop();
});

test("a message for a chat the server does not have begins a new one in its folder", async () => {
  const threadId = "01a00000-0000-7000-8000-000000000001" as ThreadId;
  unsentMessages.keep(threadHome(threadId), message("send-4", Date.now() - 70_000));
  const opened: LeftIn[] = [];
  const stop = deliverUnsent(quiet, (left) => {
    opened.push(left);
    const isGone = "threadId" in left;
    return {
      open: async () => undefined,
      isGone,
      whenSent: async () => {
        if (!isGone) unsentMessages.drop("send-4");
      },
      dispose: async () => undefined,
    };
  });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(opened).toEqual([{ threadId }, { folder: "/srv/project", key: threadId }]);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(opened).toHaveLength(2);
  stop();
});

test("the first words of a chat on another program than omp begin it on that one", async () => {
  unsentMessages.keep(newChatHome("phone"), {
    ...message("send-4", Date.now() - 120_000),
    harness: "echo",
  });
  const opened: LeftIn[] = [];
  const stop = deliverUnsent(quiet, (left) => {
    opened.push(left);
    return {
      open: async () => undefined,
      isGone: false,
      whenSent: async () => unsentMessages.drop("send-4"),
      dispose: async () => undefined,
    };
  });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(opened).toEqual([{ folder: "/srv/project", key: "phone", harness: "echo" }]);
  stop();
});

test("stopped, it looks no more", async () => {
  unsentMessages.keep(newChatHome("phone"), message("send-2", Date.now()));
  const opened: LeftIn[] = [];
  const stop = deliverUnsent(quiet, (left) => {
    opened.push(left);
    throw new Error("not to be opened");
  });
  await vi.advanceTimersByTimeAsync(10_000);
  stop();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(opened).toEqual([]);
  unsentMessages.drop("send-2");
});
