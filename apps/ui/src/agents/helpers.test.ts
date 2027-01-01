import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { expect, test } from "vitest";
import type { KnownAgent } from "./endedAgent";
import {
  helperName,
  helperRows,
  helpersSaid,
  howLong,
  inPlace,
  wakeWords,
  workedFor,
} from "./helpers";

const NOW = 100 * 60 * 60_000;
const MINUTE = 60_000;
/** One that works since so many minutes, by a report of a minute ago. */
const works = (id: string, minutes: number): KnownAgent =>
  ({
    id,
    status: "running",
    lastUpdate: NOW - MINUTE,
    progress: { durationMs: (minutes - 1) * MINUTE },
  }) as KnownAgent;
const over = (id: string, minutesAgo: number, status: SubagentSnapshot["status"] = "completed") =>
  ({ id, status, lastUpdate: NOW - minutesAgo * MINUTE }) as KnownAgent;
const ids = (rows: readonly KnownAgent[]) => rows.map(({ id }) => id).join(" ");

test("those that work stand first, the one begun last at their end, then the ended ones of the last day, the latest first", () => {
  const live = [works("New", 2), works("Old", 9)];
  const ended = [over("Yesterday", 25 * 60), over("First", 90), over("Last", 5, "failed")];
  const rows = helperRows(live, ended, [], { working: 2, now: NOW });
  expect(ids(rows)).toBe("Old New Last First");
  const many = Array.from({ length: 12 }, (_, at) => over(`E${at}`, at + 1));
  expect(ids(helperRows(live, many, [], { working: 2, now: NOW }))).toBe(
    "Old New E0 E1 E2 E3 E4 E5",
  );
});

test("one that has just ended keeps its row until its transcript says what it came to", () => {
  const before = helperRows([works("A", 9), works("B", 5)], [], [], { working: 2, now: NOW });
  const between = helperRows([works("B", 5)], [], before, { working: 1, now: NOW });
  expect(ids(between)).toBe("A B");
  const after = helperRows([works("B", 5)], [over("A", 0)], between, { working: 1, now: NOW });
  expect(after.map(({ id, status }) => `${id} ${status}`)).toEqual(["B running", "A completed"]);
  // Its omp is gone and nothing is known of its end: it does not stand as working for ever.
  expect(helperRows([], [], before, { working: 0, now: NOW })).toEqual([]);
});

test("under the pointer the rows stay where they are, and say what is so now", () => {
  const shown = [works("A", 9), works("B", 5)];
  const next = [works("B", 5), works("C", 1), over("A", 0)];
  expect(inPlace(shown, next).map(({ id, status }) => `${id} ${status}`)).toEqual([
    "A completed",
    "B running",
  ]);
});

test("a helper goes by what it is for, and a helper's own helper has its name before it", () => {
  const known = [{ id: "Reader", description: "Read the logs" }, { id: "Reader.Scan" }];
  expect(helperName("Reader", known)).toBe("Read the logs");
  expect(helperName("Reader.Scan", known)).toBe("Read the logs › Scan");
  expect(helperName("Other", [])).toBe("Other");
});

test("how many and how long are said in words", () => {
  expect([helpersSaid(0, 1), helpersSaid(2, 3)]).toEqual(["1 subagent", "3 subagents, 2 working"]);
  expect([30_000, 12 * MINUTE, 60 * MINUTE, 65 * MINUTE].map(howLong)).toEqual([
    "<1 min",
    "12 min",
    "1 h",
    "1 h 5 min",
  ]);
  expect(workedFor(works("A", 9), NOW)).toBe(9 * MINUTE);
  expect(workedFor({ ...over("A", 5), startedAt: NOW - 20 * MINUTE }, NOW)).toBe(15 * MINUTE);
  expect(workedFor(over("A", 5), NOW)).toBeNull();
  expect(wakeWords("completed")).toBe("It has finished. A message wakes it up.");
  for (const status of ["failed", "aborted"] as const)
    expect(wakeWords(status)).toBe("It has ended. A message wakes it up.");
});
