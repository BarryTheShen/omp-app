import { expect, test } from "bun:test";
import { usedUpWords, waitOf, withoutWait, withWait } from "../src/chat-host/usage-limit";

test("the wait a provider asks for is read from a failed reply, in omp's words and in the app's", () => {
  expect(waitOf("429 {} retry-after-ms=9385000")).toBe(9_385_000);
  expect(waitOf("429 {}")).toBeNull();
  const now = Date.parse("2026-12-29T10:00:00Z");
  const said = usedUpWords("Claude", 5_400_000.2, now);
  expect(said).toMatch(
    /^The limit of your Claude account is used up\. It opens again on .*December/,
  );
  expect(waitOf(said)).toBe(5_400_001);
  // Said once: a reply that is told on keeps the first.
  expect(withWait(said, 1)).toBe(said);
  expect(withoutWait(withWait("Slow down.", 5))).toBe("Slow down.");
});
