import { expect, test } from "vitest";
import { axisCost, countedOnly } from "./words";

test("a cost axis of tiny bars gets ticks that differ, not five $0.00", () => {
  const ticks = [0, 0.0001, 0.0002, 0.0003, 0.0004].map((cost) => axisCost(cost, 0.00041));
  expect(ticks).toEqual(["$0", "$0.0001", "$0.0002", "$0.0003", "$0.0004"]);
  expect(new Set([0, 0.002, 0.004, 0.006, 0.008].map((cost) => axisCost(cost, 0.0078))).size).toBe(
    5,
  );
  expect(axisCost(12.5, 40)).toBe("$12.50");
  expect(axisCost(0, 0)).toBe("$0");
});

test("the statistics say whose chats they count, where some run on another program", () => {
  const omp = { id: "omp", name: "omp", version: null };
  expect(countedOnly([])).toBeNull();
  expect(countedOnly([omp])).toBeNull();
  expect(countedOnly([omp, { id: "pi", name: "pi", version: null }])).toBe(
    "What was spent counts the chats on omp alone: the Usage panel of a chat on pi says what that one spent.",
  );
});
