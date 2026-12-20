import { describe, expect, test } from "vitest";
import { AGAIN_AFTER_MS, FRESH_MS, reloadsNow } from "./pageChanged";

describe("a page told the server serves another build", () => {
  const now = 1_000_000;

  test("reloads at once when it has just loaded", () => {
    expect(reloadsNow(800, now, null)).toBe(true);
  });

  test("offers the reload instead once it has been up a while", () => {
    expect(reloadsNow(FRESH_MS, now, null)).toBe(false);
  });

  test("does not reload again within a minute of reloading for it, so a page the worker failed to keep cannot loop", () => {
    expect(reloadsNow(800, now, now - 5_000)).toBe(false);
    expect(reloadsNow(800, now, now - AGAIN_AFTER_MS)).toBe(true);
  });
});
