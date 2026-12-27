import type { SessionEntry } from "@omp-app/contracts/chat";
import { describe, expect, test } from "vitest";
import { slowLink } from "../slowLink";
import { keptTail } from "./store";

describe("a slow link reads small windows", () => {
  test("little bandwidth makes a link slow even when its delay looks fast", () => {
    // A desktop page on a cross-border link, Dec 19: answers within 400 ms, but 1 MB took about a minute.
    expect(slowLink({ roundTripMs: 250, welcomeMs: 900, kbPerSecond: 17 })).toBe(true);
  });

  test("a fast link, or one not measured yet, reads large windows", () => {
    expect(slowLink({ roundTripMs: 20, welcomeMs: 80, kbPerSecond: 9_000 })).toBe(false);
    expect(slowLink({ roundTripMs: undefined, welcomeMs: undefined, kbPerSecond: undefined })).toBe(
      false,
    );
  });
});

describe("the window kept for a chat's next open", () => {
  const entry = (id: string, text: string) =>
    ({ type: "message", id, text }) as unknown as SessionEntry;

  test("keeps the newest entries that fit, and the newest one even alone over the budget", () => {
    const entries = [
      entry("a", "x".repeat(100)),
      entry("b", "y".repeat(100)),
      entry("c", "z".repeat(100)),
    ];
    const size = JSON.stringify(entries[2]).length;
    expect(keptTail(entries, size * 2 + 1).map((kept) => kept.id)).toEqual(["b", "c"]);
    expect(keptTail(entries, 10).map((kept) => kept.id)).toEqual(["c"]);
    expect(keptTail([], 10)).toEqual([]);
  });
});
