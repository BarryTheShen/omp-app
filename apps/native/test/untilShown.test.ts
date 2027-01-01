/** A sheet that iOS did not show is asked for again until it stands (`untilShown.ts`). */
import { afterAll, afterEach, beforeEach, expect, jest, test } from "bun:test";
import { act, createElement } from "react";
import { useUntilShown } from "../src/untilShown";
import { openPage } from "./wholeList";

const page = openPage();
afterAll(page.close);
beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

test("a sheet is another one until one says that it is shown, and then stays", async () => {
  // @ts-expect-error react-dom carries no types here.
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.createElement("div"));
  let sheet = { tries: -1, onShow: () => {} };
  const Sheet = () => {
    sheet = useUntilShown();
    return null;
  };
  await act(async () => root.render(createElement(Sheet)));
  const later = async (ms: number) => {
    await act(async () => void jest.advanceTimersByTime(ms));
    return sheet.tries;
  };
  expect(await later(1_000)).toBe(0);
  // Under a page that covers all.
  expect(await later(4_000)).toBe(3);
  sheet.onShow();
  expect(await later(10_000)).toBe(3);
  await act(async () => root.unmount());
});
