import type { AppClient } from "@omp-app/client";
import type { RunningChat } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { pressUndo } from "../undoOffer";
import { holdChats, nextHold } from "./holdChats";

const chat = (threadId: string, state: RunningChat["state"]) =>
  ({ threadId, state }) as RunningChat;

test("Undo after Pause all resumes only the chats it paused, not one paused before", async () => {
  const asked: unknown[] = [];
  const client = {
    port: () => ({
      pauseAll: async (args: { threadIds: readonly string[] }) => {
        asked.push(args);
        return { chats: args.threadIds.length };
      },
    }),
  } as unknown as AppClient;
  await holdChats(
    client,
    [chat("works", "working"), chat("held", "paused"), chat("idle", "idle")],
    true,
  );
  pressUndo();
  expect(asked).toEqual([
    { paused: true, threadIds: ["works", "idle"] },
    { paused: false, threadIds: ["works", "idle"] },
  ]);
});

test("the button pauses while any chat still runs, and resumes once all are paused", () => {
  expect(nextHold([chat("one", "paused"), chat("two", "waiting")])).toBe("pause");
  expect(nextHold([chat("one", "paused")])).toBe("resume");
});
