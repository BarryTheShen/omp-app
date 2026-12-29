import { expect, test } from "vitest";
import type { ChatQueue, GoingMessage } from "./store";
import { lastQueued, takeBackStep } from "./takeBack";

const queue = (steering: string[], followUp: string[]): ChatQueue => ({
  taken: [],
  steering,
  followUp,
  images: { steering: [], followUp: [] },
});
const sent = (text: string, name: GoingMessage["queue"] = "followUp"): GoingMessage => ({
  text,
  images: [],
  sendId: text,
  queue: name,
});

test("the last queued message is the one still on its way, then omp's last follow-up, then its last steer", () => {
  expect(lastQueued(queue(["a"], ["b", "c"]), [sent("d", "steering")])).toEqual({
    message: "d",
    queue: "steering",
  });
  expect(lastQueued(queue(["a"], ["b", "c"]), [])).toEqual({ message: "c", queue: "followUp" });
  expect(lastQueued(queue(["a"], []), [])).toEqual({ message: "a", queue: "steering" });
  expect(lastQueued(queue([], []), [])).toBeNull();
  // What a program sent into the chat stays where it is.
  const notice = '<app-notice source="wake">\nIt is nine.\n</app-notice>';
  expect(lastQueued(queue(["a", notice], [notice]), [])).toEqual({
    message: "a",
    queue: "steering",
  });
  expect(lastQueued(queue([notice], []), [])).toBeNull();
});

test("a message asked back waits while it is on its way, is taken once omp has it, and stays sent when it has begun", () => {
  const asked = { message: "later", queue: "followUp" } as const;
  expect(takeBackStep(asked, queue([], []), [sent("later")])).toBe("wait");
  expect(takeBackStep(asked, queue([], ["later"]), [])).toBe("take");
  expect(takeBackStep(asked, queue([], ["later"]), [sent("later")])).toBe("take");
  expect(takeBackStep(asked, queue([], []), [])).toBe("gone");
  // The same words in the other queue are another message.
  expect(takeBackStep(asked, queue(["later"], []), [sent("later", "steering")])).toBe("gone");
});
