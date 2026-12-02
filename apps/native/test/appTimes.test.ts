import { expect, test } from "bun:test";
import { stepMarks } from "../src/appTimes";

test("a phase's marks are whole milliseconds from its start, named by step", () => {
  expect(stepMarks(1000.4, { connected: 1180.9, list: 1460.2 })).toEqual({
    connected_ms: 181,
    list_ms: 460,
  });
});

test("a step not reached is left out rather than sent as zero", () => {
  expect(stepMarks(0, { connected: 250, rows: undefined })).toEqual({ connected_ms: 250 });
});
