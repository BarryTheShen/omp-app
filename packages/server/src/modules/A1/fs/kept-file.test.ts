import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readKept, writeKept } from "./kept-file";
import { removeTree } from "./remove-tree";

const DATA = join(import.meta.dir, "../../../../../../.data");
const folders: string[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => removeTree(folder)));
});

const names = (saved: unknown): string[] => (saved as { names: string[] }).names.slice();

async function newFolder(): Promise<string> {
  await Bun.write(join(DATA, ".keep"), "");
  const folder = await mkdtemp(join(DATA, "kept-file-"));
  folders.push(folder);
  return folder;
}

test("a kept file that cannot be read for a moment is read then, and stays where it is", async () => {
  const folder = await newFolder();
  const path = join(folder, "list.json");
  await writeKept(path, { names: ["one"] });
  await chmod(path, 0);
  const reading = readKept(path, [], names);
  reading.catch(() => undefined);
  // The first try has failed by then; the next ones come over a second and a half.
  await Bun.sleep(20);
  await chmod(path, 0o600).catch(() => undefined);
  expect(await reading).toEqual(["one"]);
  expect(await readdir(folder)).toEqual(["list.json"]);
});

test("a kept file reads back; without one there is nothing, and one that cannot be read is moved aside, not written over", async () => {
  const folder = await newFolder();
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
