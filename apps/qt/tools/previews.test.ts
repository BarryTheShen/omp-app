// Which files open as pages and why one has none (`core/src/files.rs`), held to the contract and to the web's words.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  ARCHIVE_ENDINGS,
  PAGES_ENDINGS,
  SHEET_ENDINGS,
} from "../../../packages/contracts/src/ports/A1/workspace-files";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const core = read("../core/src/files.rs");
const listed = (name: string): string[] => {
  const from = core.indexOf(`const ${name}`);
  const list = core.slice(core.indexOf("= &[", from), core.indexOf("];", from));
  return [...list.matchAll(/"([\w.]+)"/g)].map((each) => each[1] ?? "");
};

test("the same files open as pages, and the same of them as sheets", () => {
  const sheets = listed("SHEET_ENDINGS");
  expect(sheets.sort()).toEqual([...SHEET_ENDINGS].sort());
  expect([...sheets, ...listed("PAGE_ENDINGS")].sort()).toEqual([...PAGES_ENDINGS].sort());
});

test("the same archives are listed", () => {
  expect(listed("ARCHIVE_ENDINGS")).toEqual([...ARCHIVE_ENDINGS]);
});

test("a file without pages says why in the web's words", () => {
  const web = read("../../ui/src/panels/files/PagesView.tsx");
  const said = web.slice(
    web.indexOf("const WHY_NOT"),
    web.indexOf("} as const", web.indexOf("const WHY_NOT")),
  );
  const words = [...said.matchAll(/(\w+):\s*"([^"]+)"/g)].map((each) => [each[1], each[2]]);
  expect(words).toHaveLength(5);
  const from = core.indexOf("const WHY_NO_PAGES");
  const ours = [
    ...core.slice(from, core.indexOf("\n];", from)).matchAll(/\("(\w+)", "([^"]+)"\)/g),
  ];
  expect(ours.map((each) => [each[1], each[2]])).toEqual(words);
});
