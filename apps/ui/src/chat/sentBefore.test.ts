import { expect, it } from "vitest";
import { type Browsing, stepThroughSent } from "./sentBefore";

/** A box whose Up and Down are pressed. */
function boxOf(sent: string[], value = "") {
  let at: Browsing | null = null;
  const box = {
    value,
    press(step: 1 | -1) {
      const next = stepThroughSent(sent, at, box.value, step);
      if (next === null) return false;
      at = next.at;
      box.value = next.value;
      return true;
    },
  };
  return box;
}

it("Up after a message found with Up was sent brings that message, not the one before it", () => {
  const sent = ["build", "run the tests"];
  const box = boxOf(sent);
  box.press(-1);
  expect(box.value).toBe("run the tests");
  sent.push(box.value);
  box.value = "";
  box.press(-1);
  expect(box.value).toBe("run the tests");
});

it("goes back through what was sent and down to what was typed, also as older messages are read in", () => {
  const sent = ["b", "c"];
  const box = boxOf(sent, "typed");
  expect(box.press(1)).toBe(false);
  box.press(-1);
  box.press(-1);
  sent.unshift("a");
  box.press(-1);
  expect(box.value).toBe("a");
  expect(box.press(-1)).toBe(true);
  expect(box.value).toBe("a");
  for (const _ of sent) box.press(1);
  expect(box.value).toBe("typed");
  expect(box.press(1)).toBe(false);
});
