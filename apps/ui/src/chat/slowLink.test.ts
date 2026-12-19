import { describe, expect, test } from "vitest";
import { slowLink } from "./controller";

describe("a slow link reads small windows", () => {
  test("little bandwidth makes a link slow even when its delay looks fast", () => {
    // The owner's desktop page from China, Dec 19: answers within 400 ms, but 1 MB took about a minute.
    expect(slowLink({ roundTripMs: 250, welcomeMs: 900, kbPerSecond: 17 })).toBe(true);
  });

  test("a fast link, or one not measured yet, reads large windows", () => {
    expect(slowLink({ roundTripMs: 20, welcomeMs: 80, kbPerSecond: 9_000 })).toBe(false);
    expect(slowLink({ roundTripMs: undefined, welcomeMs: undefined, kbPerSecond: undefined })).toBe(
      false,
    );
  });
});
