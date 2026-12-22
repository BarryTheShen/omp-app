import { describe, expect, test } from "vitest";
import { AGAIN_AFTER_MS, FRESH_MS, reloadsNow } from "./pageChanged";

describe("a page told the server serves another build", () => {
  const now = 1_000_000;

  test("reloads at once when it has just loaded", () => {
    expect(reloadsNow(800, false, now, null)).toBe(true);
  });

  test("offers the reload instead once it has been up a while, or its person has begun", () => {
    expect(reloadsNow(FRESH_MS, false, now, null)).toBe(false);
    expect(reloadsNow(800, true, now, null)).toBe(false);
  });

  test("does not reload again within a minute of reloading for it, so a page the worker failed to keep cannot loop", () => {
    expect(reloadsNow(800, false, now, now - 5_000)).toBe(false);
    expect(reloadsNow(800, false, now, now - AGAIN_AFTER_MS)).toBe(true);
  });
});
