// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { testPage } from "./testPage";
import { usePassing } from "./usePassing";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("words go by themselves, and stand as long once more when the same are said again", async () => {
  let say: (words: string | null) => void = () => undefined;
  const Line = () => {
    const [words, set] = usePassing(10_000);
    say = set;
    return words;
  };
  const { page, now } = await testPage(<Line />);
  await now(() => say("Could not pin the chat"));
  await now(() => vi.advanceTimersByTime(8_000));
  await now(() => say("Could not pin the chat"));
  await now(() => vi.advanceTimersByTime(8_000));
  expect(page.textContent).toBe("Could not pin the chat");
  await now(() => vi.advanceTimersByTime(2_000));
  expect(page.textContent).toBe("");
});
