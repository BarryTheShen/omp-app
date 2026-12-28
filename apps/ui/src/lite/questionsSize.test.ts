import { expect, it } from "vitest";
import { sizeAfter } from "./questionsSize";

it("shows the next question above the box once the last ones, opened over the chat, are answered", () => {
  const answered = sizeAfter("full", 1, 0);
  expect(sizeAfter(answered, 0, 1)).toBe("docked");
  // While some are left it stays as it was put.
  expect(sizeAfter("full", 2, 1)).toBe("full");
  expect(sizeAfter("full", 1, 2)).toBe("full");
  expect(sizeAfter("folded", 2, 1)).toBe("folded");
  expect(sizeAfter("folded", 1, 2)).toBe("docked");
});
