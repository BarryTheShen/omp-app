import { expect, test } from "vitest";
import { formKey } from "./formKeys";

/** A key pressed on a button of the form (`role` null: a plain one, as Skip is) or, without one, in a text box. */
const press = (
  key: string,
  {
    on,
    shiftKey = false,
    isComposing = false,
  }: {
    on?: { role: "radio" | "checkbox" | null };
    shiftKey?: boolean;
    isComposing?: boolean;
  } = {},
) =>
  formKey({
    key,
    shiftKey,
    nativeEvent: { isComposing, keyCode: 0 } as KeyboardEvent,
    target: {
      matches: (what: string) =>
        what.startsWith("button") &&
        on !== undefined &&
        (on.role === null || !what.includes(`[role='${on.role}']`)),
    } as unknown as EventTarget,
  });

test("Enter in a box or on an answer submits the form, on Skip, Hide or a card's side it presses that button", () => {
  expect(press("Enter")).toBe("submit");
  expect(press("Enter", { on: { role: "radio" } })).toBe("submit");
  expect(press("Enter", { on: { role: "checkbox" } })).toBe("submit");
  expect(press("Enter", { on: { role: null } })).toBeNull();
  expect(press("Enter", { shiftKey: true })).toBeNull();
});

test("Esc puts the form away, but not while an input method composes a word", () => {
  expect(press("Escape")).toBe("hide");
  expect(press("Escape", { isComposing: true })).toBeNull();
  expect(press("Enter", { isComposing: true })).toBeNull();
});
