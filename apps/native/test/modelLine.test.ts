import { expect, test } from "bun:test";
import { lineIn, modelLines } from "../src/modelLine";

const lines = modelLines("default", "Opus 5.6", "high");

test("the model stays where the whole line does not fit: the role goes first, then how it thinks", () => {
  expect(lineIn(lines, 300, 1)).toEqual({ line: "default · Opus 5.6 · high", sign: true });
  expect(lineIn(lines, 140, 1)).toEqual({ line: "Opus 5.6 · high", sign: true });
  expect(lineIn(lines, 95, 1)).toEqual({ line: "Opus 5.6", sign: true });
  expect(lineIn(lines, 75, 1)).toEqual({ line: "Opus 5.6", sign: false });
});

test("larger type needs more room, up to what the chip lets it grow", () => {
  expect(lineIn(lines, 140, 1.4).line).toBe("Opus 5.6");
  expect(lineIn(lines, 200, 1.6)).toEqual(lineIn(lines, 200, 3.5));
});

test("a chat without a role or a level has fewer lines, and an older kept line is the only one", () => {
  expect(modelLines(undefined, "Opus 5.6", undefined)).toBe("Opus 5.6");
  expect(modelLines(undefined, "Opus 5.6", "high").split("\n")).toHaveLength(2);
  expect(lineIn("default · Opus 5.6 · high", 60, 1).line).toBe("default · Opus 5.6 · high");
});
