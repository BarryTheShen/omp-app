import { expect, test } from "bun:test";
import {
  usedUpFor,
  usedUpWords,
  waitOf,
  withoutWait,
  withWait,
} from "../src/chat-host/usage-limit";

test("the wait a provider asks for is read from a failed reply, in omp's words and in the app's", () => {
  expect(waitOf("429 {} retry-after-ms=9385000")).toBe(9_385_000);
  expect(waitOf("429 {}")).toBeNull();
  const now = Date.parse("2026-12-29T10:00:00Z");
  const said = usedUpWords("Claude", 5_400_000.2, now);
  expect(said).toMatch(
    /^The limit of your Claude account is used up\. It opens again on .*December/,
  );
  expect(waitOf(said)).toBe(5_400_001);
  expect(withoutWait(said)).toMatch(/\d{2}:\d{2} \S+\.$/);
  expect(withoutWait("429 Slow down retry-after-ms=5")).toBe("429 Slow down");
  // Said once: a reply that is told on keeps the first.
  expect(withWait(said, 1)).toBe(said);
  expect(withoutWait(withWait("Slow down.", 5))).toBe("Slow down.");
});

test("the person reads when a limit opens again in the form and the hour of their own app", () => {
  const now = Date.parse("2026-12-29T10:00:00Z");
  const moment = (at: number) => `at ${new Date(at).toISOString().slice(11, 16)}`;
  const said = usedUpWords("Claude", 5_400_000, now);
  expect(usedUpFor(said, now, moment)).toBe(
    "The limit of your Claude account is used up. It opens again at 11:30.",
  );
  // A provider's own words stay as they are, without the app's note.
  expect(usedUpFor("429 Slow down. retry-after-ms=5", now, moment)).toBe("429 Slow down.");
  expect(usedUpFor("503 overloaded", now, moment)).toBe("503 overloaded");
});
