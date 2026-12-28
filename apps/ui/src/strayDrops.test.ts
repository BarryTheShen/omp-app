import { expect, test } from "vitest";
import { ignoreStrayDrops } from "./strayDrops";

/** A drag over the page, or its end, with what is dragged. */
function drag(type: "dragover" | "drop", kind: string) {
  const dataTransfer = { types: [kind], dropEffect: "copy" };
  return Object.assign(new Event(type, { cancelable: true }), { dataTransfer });
}

test("a file dropped beside the box is not opened in the app's place; one that a box takes is left to it", () => {
  const page = new EventTarget();
  const box = (event: Event): void => {
    if ((event as unknown as { inBox?: boolean }).inBox) event.preventDefault();
  };
  page.addEventListener("dragover", box);
  ignoreStrayDrops(page);
  for (const type of ["dragover", "drop"] as const) {
    const file = drag(type, "Files");
    page.dispatchEvent(file);
    expect([file.defaultPrevented, file.dataTransfer.dropEffect]).toEqual([true, "none"]);
    // Selected text dragged into a text field.
    const text = drag(type, "text/plain");
    page.dispatchEvent(text);
    expect(text.defaultPrevented).toBe(false);
  }
  const taken = Object.assign(drag("dragover", "Files"), { inBox: true });
  page.dispatchEvent(taken);
  expect(taken.dataTransfer.dropEffect).toBe("copy");
});
