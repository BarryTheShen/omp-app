import type { FolderPath } from "@omp-app/contracts";
import { expect, test, vi } from "vitest";
import { keepDraftsIn } from "../chat/drafts";
import { newChatHome, unsentMessages } from "../chat/unsent";
import { firstWritten } from "./leftOver";

const words: Record<string, string> = { slow: "and this too", other: "never sent" };
vi.mock("../chat/drafts", async (original) => ({
  ...(await original<typeof import("../chat/drafts")>()),
  newChatText: async (box: string) => words[box] ?? "",
}));
vi.mock("../chat/keptBoxes", () => ({ keptBoxes: () => ({ load: async () => undefined }) }));

test("New chat goes on with no box whose first message is on its way: what is typed there is that chat's next one", async () => {
  const kept = new Map<string, string>();
  keepDraftsIn({
    get: async (key) => kept.get(key),
    set: async (key, text) => void kept.set(key, text),
    del: async (key) => void kept.delete(key),
  });
  const boxes = ["empty", "slow", "other"];
  unsentMessages.keep(newChatHome("slow"), {
    sendId: "s1",
    at: Date.now(),
    text: "the first message",
    mode: "auto",
    images: [],
    folder: "/w" as FolderPath,
  });
  expect(await firstWritten(boxes)).toBe("other");
  // It came back, or went: the box is only a box again.
  unsentMessages.drop("s1");
  expect(await firstWritten(boxes)).toBe("slow");
  expect(await firstWritten(["empty"])).toBeNull();
});
