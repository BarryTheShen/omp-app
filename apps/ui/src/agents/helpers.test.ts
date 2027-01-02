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

test("only those that work have a row, the one begun last at the end, and each keeps its place", () => {
  const before = helperRows([works("New", 2), over("Done", 5), works("Old", 9)], []);
  expect(ids(before)).toBe("Old New");
  // The first one ends, and one that says no start time begins: the other stays where it was.
  const after = helperRows([over("Old", 0), works("Third", 1), works("New", 3)], before);
  expect(ids(after)).toBe("New Third");
  expect(helperRows([over("New", 0)], after)).toEqual([]);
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
  expect([0, 1, 3].map(helpersSaid)).toEqual([
    "No subagent running",
    "1 subagent running",
    "3 subagents running",
  ]);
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
