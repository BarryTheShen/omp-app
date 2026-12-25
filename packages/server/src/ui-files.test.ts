import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "./modules/A1/fs/remove-tree";
import { UiFiles } from "./ui-files";

const HOUR = 60 * 60_000;
let folder: string;
let ui: string;
let now: number;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "omp-app-ui-files-"));
  ui = join(folder, "ui");
  now = Date.UTC(2026, 11, 23);
});
afterEach(() => removeTree(folder));

/** An update: the web app's folder becomes this build's. */
async function build(name: string): Promise<void> {
  await removeTree(ui);
  await mkdir(join(ui, "assets"), { recursive: true });
  await writeFile(join(ui, "assets/vendor.js"), "vendor");
  await writeFile(join(ui, `assets/index-${name}.js`), name);
  await writeFile(join(ui, "index.html"), name);
  await utimes(join(ui, "index.html"), now / 1000, now / 1000);
}
const kept = async () => (await readdir(join(folder, "kept/assets"))).sort();

test("a build's files stay after an update, and go three days after it was last served", async () => {
  const files = new UiFiles({ uiRoot: ui, dir: join(folder, "kept"), now: () => now });
  await build("one");
  await files.served();
  // Served for a week, its page asked for now and then: that is not three days gone.
  for (let day = 0; day < 7; day += 1) {
    now += 24 * HOUR;
    await files.served();
  }
  await build("two");
  await files.served();
  expect(await kept()).toEqual(["index-one.js", "index-two.js", "vendor.js"]);
  expect(await readFile(join(files.root, "assets/index-one.js"), "utf8")).toBe("one");

  now += 2 * 24 * HOUR;
  await build("three");
  await files.served();
  now += 2 * 24 * HOUR;
  await build("four");
  await files.served();
  // No page asked for the first or the second in four days; a file every build has is not old.
  expect(await kept()).toEqual(["index-four.js", "index-three.js", "vendor.js"]);
});

test("a folder that cannot be read says so, and the next page tries again", async () => {
  const failures: unknown[] = [];
  const files = new UiFiles({
    uiRoot: ui,
    dir: join(folder, "kept"),
    now: () => now,
    failed: (failure) => failures.push(failure),
  });
  await files.served();
  expect(failures).toHaveLength(1);
  await build("one");
  await files.served();
  expect(failures).toHaveLength(1);
  expect(await kept()).toEqual(["index-one.js", "vendor.js"]);
});
