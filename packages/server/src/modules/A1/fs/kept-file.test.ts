import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readKept, writeKept } from "./kept-file";
import { removeTree } from "./remove-tree";

const DATA = join(import.meta.dir, "../../../../../../.data");
const folders: string[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => removeTree(folder)));
});

const names = (saved: unknown): string[] => (saved as { names: string[] }).names.slice();

test("a kept file reads back; without one there is nothing, and one that cannot be read is moved aside, not written over", async () => {
  await Bun.write(join(DATA, ".keep"), "");
  const folder = await mkdtemp(join(DATA, "kept-file-"));
  folders.push(folder);
  const path = join(folder, "list.json");
  expect(await readKept(path, [], names)).toEqual([]);
  await writeKept(path, { names: ["one"] });
  expect(await readKept(path, [], names)).toEqual(["one"]);

  for (const broken of ['{"names": ["on', '{"other": 1}']) {
    await writeFile(path, broken);
    await expect(readKept(path, [], names)).rejects.toThrow();
    // What the app starts with now is saved beside it.
    await writeKept(path, { names: ["new"] });
    const [aside] = (await readdir(folder)).filter((name) => name !== "list.json");
    expect(aside).toStartWith("list.json.unreadable-");
    expect(await readFile(join(folder, aside ?? ""), "utf8")).toBe(broken);
    await rm(join(folder, aside ?? ""));
  }
});
