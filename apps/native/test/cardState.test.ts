/** What was filled in in a question card, kept until it is answered (`cardState`). */
import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { HostDialogRequest } from "@omp-app/contracts/chat-host";
import { files } from "./fakeFiles";

const { cardName, forgetCard, forgetReadCards, keepField, keptField, withOther } = await import(
  "../src/cardState"
);
const { NOTHING_CHOSEN } = await import("../../ui/src/chat/asks");

const question = (message: string) =>
  ({
    id: "host-1",
    method: "ui.confirm",
    params: { title: "Go on?", message },
  }) as HostDialogRequest;

beforeEach(() => {
  jest.useFakeTimers();
  files.clear();
  forgetReadCards();
});
afterEach(() => {
  jest.useRealTimers();
});

test("an answer begun is there after iOS ended the app, until it is sent", () => {
  const card = cardName("t-1", question("a"));
  keepField(card, "texts", ["half an ans"]);
  keepField(card, "texts", ["half an answer"]);
  keepField(card, "tab", 1);
  jest.advanceTimersByTime(300);
  forgetReadCards();
  expect([keptField(card, "texts"), keptField(card, "tab")]).toEqual([["half an answer"], 1]);
  forgetCard(card);
  jest.advanceTimersByTime(300);
  forgetReadCards();
  expect(keptField(card, "texts")).toBeUndefined();
});

test("another chat's question, and a later one under the same id, begin empty", () => {
  keepField(cardName("t-1", question("a")), "value", "mine");
  expect(keptField(cardName("t-2", question("a")), "value")).toBeUndefined();
  expect(keptField(cardName("t-1", question("b")), "value")).toBeUndefined();
});

test("what may be a key or a code is never written to the phone's files", () => {
  const card = cardName("t-1", question("code"));
  keepField(card, "value", "hunter2", true);
  jest.advanceTimersByTime(300);
  expect(keptField(card, "value")).toBe("hunter2");
  expect([...files.values()].join()).not.toContain("hunter2");
});

test("an answer of your own is there again after a tap on an option beside it", () => {
  const typed = { ...withOther(NOTHING_CHOSEN, true, []), typed: "neither, and here is why" };
  const slipped = withOther(typed, false, ["SQLite"]);
  // It does not go with the option.
  expect(slipped).toMatchObject({ picked: ["SQLite"], typed: undefined });
  expect(withOther(slipped, true, [])).toMatchObject({
    picked: [],
    typed: "neither, and here is why",
  });
  expect(withOther(NOTHING_CHOSEN, true, []).typed).toBe("");
});
