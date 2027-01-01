import { describe, expect, it } from "vitest";
import { foldedAtFirst, jsonLines, jsonlLines, jsonRows, laidOut } from "./json";

/** The lines as they stand in the view. */
const drawn = (text: string, folded: ReadonlySet<number> = new Set()): string[] | null => {
  const lines = jsonLines(text);
  if (lines === null) return null;
  return jsonRows(lines, folded).map((at) => {
    const line = lines[at];
    if (line === undefined) return "";
    const own = `${" ".repeat(line.depth)}${line.name === null ? "" : `${line.name}: `}${line.value}`;
    const end = folded.has(at) ? `${line.holds}${lines[line.ends ?? at]?.value}` : "";
    return `${own}${end}${line.comma ? "," : ""}`;
  });
};

describe("a JSON text, a value a line", () => {
  it("has a line for each value, and for where an object or a list ends", () => {
    expect(drawn('{"a":[1,{"b":null}],"c":{},"d":[],"e":"x, {y}: \\"z\\""}')).toEqual([
      "{",
      ' "a": [',
      "  1,",
      "  {",
      '   "b": null',
      "  }",
      " ],",
      ' "c": {},',
      ' "d": [],',
      ' "e": "x, {y}: \\"z\\""',
      "}",
    ]);
  });

  it("writes every value as the file does", () => {
    expect(drawn("[12345678901234567890, 1.50, -0, 1E5, true]")).toEqual([
      "[",
      " 12345678901234567890,",
      " 1.50,",
      " -0,",
      " 1E5,",
      " true",
      "]",
    ]);
  });

  it("is null for a text that is none", () => {
    for (const text of ["", "{", "{a: 1}", "// no\n{}", "[1,]"]) expect(drawn(text)).toBeNull();
  });

  it("holds back what is in a folded one, and says how many it holds", () => {
    const text = '{"a":[1,[2,3]],"b":{"c":1}}';
    expect(drawn(text, new Set([1]))).toEqual(["{", ' "a": [2]', ' "b": {', '  "c": 1', " }", "}"]);
    expect(drawn(text, new Set([0, 1]))).toEqual(["{2}"]);
  });

  it("takes a long string and deep lists", () => {
    const long = `"${'\\"'.repeat(300_000)}"`;
    expect(jsonLines(`[${long}]`)?.[1]?.value).toBe(long);
    expect(jsonLines("[".repeat(3_000) + "]".repeat(3_000))?.length).toBe(5_999);
  });

  it("reads a file with a value on each line, and leaves one that was cut as it is", () => {
    const lines = jsonlLines('{"a":1}\n\n[2]\r\n{"b":');
    expect(lines.map(({ value, ends }) => [value, ends])).toEqual([
      ["{", 2],
      ["1", null],
      ["}", null],
      ["[", 5],
      ["2", null],
      ["]", null],
      ['{"b":', null],
    ]);
  });

  it("is open at first when it is short; a longer one shows what its outermost holds", () => {
    const list = (length: number) =>
      jsonLines(JSON.stringify({ all: Array.from({ length }, () => ({ a: 1 })) })) ?? [];
    expect(foldedAtFirst(list(5)).size).toBe(0);
    const long = list(200);
    expect(jsonRows(long, foldedAtFirst(long))).toEqual([0, 1, long.length - 1]);
    const each = jsonlLines('{"a":1}\n'.repeat(200));
    expect(jsonRows(each, foldedAtFirst(each)).length).toBe(200);
  });
});

it("lays out a text without line breaks, its values as they are written; one with lines of its own stays", () => {
  const value = {
    name: "a, {b}: [c]",
    list: [1, [], {}],
    deep: { on: true, none: null },
    more: "x".repeat(60),
  };
  const packed = JSON.stringify(value);
  expect(laidOut(`${packed}\n`)).toBe(JSON.stringify(value, null, 2));
  expect(laidOut(packed.replace("1,", "12345678901234567890.50,"))).toContain(
    "12345678901234567890.50",
  );
  expect(laidOut(JSON.stringify(value, null, 2))).toBeNull();
  expect(laidOut(packed.slice(1))).toBeNull();
  expect(laidOut('{"short":1}')).toBeNull();
});
