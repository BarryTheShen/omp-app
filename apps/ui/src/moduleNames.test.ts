import { readdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

// On macOS and Windows `./HtmlPreview` and `./htmlPreview` are one file, and the app could not be built there.
test("no two modules of a folder differ only in upper and lower case", () => {
  const spellings = new Map<string, Set<string>>();
  for (const path of readdirSync(dirname(fileURLToPath(import.meta.url)), {
    recursive: true,
    encoding: "utf8",
  })) {
    if (!/\.tsx?$/.test(path)) continue;
    const name = path.replace(/\.tsx?$/, "");
    const key = name.toLowerCase();
    spellings.set(key, (spellings.get(key) ?? new Set()).add(name));
  }
  const alike = [...spellings.values()].filter((each) => each.size > 1).map((each) => [...each]);
  expect(alike).toEqual([]);
});
