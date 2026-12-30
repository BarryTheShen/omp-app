/** What a sheet shows while iOS slides it away (`asShown.ts`). */
import { afterAll, expect, test } from "bun:test";
import { act, createElement } from "react";
import { useAsShown } from "../src/asShown";
import { openPage } from "./wholeList";

const page = openPage();
afterAll(page.close);

test("a sheet that was shut keeps what it showed until it is gone, and opens with what it is given then", async () => {
  // @ts-expect-error react-dom carries no types here.
  const { createRoot } = await import("react-dom/client");
  const place = document.createElement("div");
  const root = createRoot(place);
  const Sheet = ({ words }: { readonly words: string | null }) =>
    createElement("p", null, useAsShown(words !== null, words ?? ""));
  const show = async (words: string | null) => {
    await act(async () => root.render(createElement(Sheet, { words })));
    return place.textContent;
  };
  expect(await show("one")).toBe("one");
  expect(await show("one, longer")).toBe("one, longer");
  expect(await show(null)).toBe("one, longer");
  expect(await show("two")).toBe("two");
  await act(async () => root.unmount());
});
