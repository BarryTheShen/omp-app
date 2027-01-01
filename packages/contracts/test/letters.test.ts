import { expect, test } from "bun:test";
import { firstLetters, jsonWithoutHalves } from "../src";

test("a text is cut before an emoji, never through it", () => {
  expect(firstLetters("names 🕵️ here", 6)).toBe("names ");
  expect(firstLetters("names 🕵️ here", 7)).toBe("names ");
  expect(firstLetters("names 🕵️ here", 8)).toBe("names 🕵");
  expect(firstLetters("short", 40)).toBe("short");
});

test("half an emoji is left out of what is sent, and all else stays as it is", () => {
  const sent = (value: unknown) => JSON.parse(jsonWithoutHalves(JSON.stringify(value)));
  const cut = "names 🕵️".slice(0, 7);
  expect(JSON.stringify(cut)).toContain("\\ud83d");
  expect(sent({ last: `${cut}…`, [cut]: [cut, 1] })).toEqual({
    last: "names …",
    "names ": ["names ", 1],
  });
  expect(sent("\udd75 and \\\ud83d")).toBe(" and \\");
  // Code that names one is words.
  const code = { words: "/[\\ud800-\\udbff]$/ and C:\\\\udead 🕵️", lines: "a\nb" };
  expect(sent(code)).toEqual(code);
});
