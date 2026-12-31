import { expect, test } from "vitest";
import { afterPause } from "./pauseText";

test("what was typed after /pause is left, and only /pause itself is taken as one", () => {
  expect(afterPause(" /pause ")).toBe("");
  expect(afterPause("/pause then look at the tests")).toBe("then look at the tests");
  expect(afterPause("/pause\nand this\nas well")).toBe("and this\nas well");
  expect(afterPause("/paused work")).toBeNull();
  expect(afterPause("say /pause")).toBeNull();
});
