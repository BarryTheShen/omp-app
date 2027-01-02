import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, symlink } from "node:fs/promises";
import { join } from "node:path";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { isChanged, keptIn, notAsMeant, pinned, placesIn, waysPast } from "./places";

const DATA = join(import.meta.dir, "../../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

/** A folder with these files in it, and these links (`at -> to`). */
async function folder(files: readonly string[], links: Readonly<Record<string, string>> = {}) {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await realpath(await mkdtemp(join(DATA, "places-")));
  roots.push(root);
  for (const file of files) await Bun.write(join(root, file), "");
  for (const [at, to] of Object.entries(links)) await symlink(to, join(root, at));
  return root;
}

// A wall is Linux's: its places are written as Linux writes them.
const linux = test.skipIf(process.platform === "win32");

linux("what omp starts programs from is for reading, in the folder and below it", async () => {
  const root = await folder([
    ".omp/extensions/a.ts",
    "one/.mcp.json",
    "one/two/three/.claude/settings.json",
    "one/two/three/four/.omp/mcp.json",
    "omp/a.txt",
  ]);
  const found = keptIn(root).map((path) => path.slice(root.length + 1));
  expect(found.sort()).toEqual([".omp", "one/.mcp.json", "one/two/three/.claude"]);
});

linux("a folder is changed when an agent may change it, one around it or one in it", async () => {
  const root = await folder(["work/app/a.txt", "other/b.txt"]);
  const changed = [join(root, "work/app")];
  for (const at of ["work", "work/app", "work/app/deeper", ""])
    expect([at, isChanged(join(root, at), changed)]).toEqual([at, true]);
  for (const at of ["other", "work/application"])
    expect([at, isChanged(join(root, at), changed)]).toEqual([at, false]);
});

// A link needs rights of its own on Windows, and there is no wall there.
describe.skipIf(process.platform === "win32")("the ways to what a person named", () => {
  test("follow the person's own links, never one in a folder an agent may change", async () => {
    const root = await folder(["disk/work/a.txt", "secret/key"], {
      mine: "disk",
      "disk/work/its": "../../secret",
      round: "round",
    });
    const way = waysPast([join(root, "mine/work")]);
    expect(way(join(root, "mine/work"))).toBe(join(root, "disk/work"));
    expect(way(join(root, "mine/work/a.txt"))).toBe(join(root, "disk/work/a.txt"));
    expect(() => way(join(root, "mine/work/its"))).toThrow(
      `${join(root, "disk/work/its")} is a link on the way to`,
    );
    expect(waysPast([])(join(root, "mine/work/its/key"))).toBe(join(root, "secret/key"));
    expect(way(join(root, "gone/a.txt"))).toBeNull();
    expect(way(join(root, "round"))).toBeNull();
  });

  test("a folder's repositories, work copies and submodules are found, and what is pinned for them", async () => {
    const root = await folder(
      [
        "app/.git/config",
        "app/.git/modules/part/HEAD",
        "app/part/.git",
        "app/node_modules/x/.git/config",
        "a/b/c/.git/config",
        "a/b/c/d/.git/config",
        "store/HEAD",
        "store/objects/x",
        "store/refs/x",
        "notes/a.txt",
      ],
      { "notes/.git": "../app/.git" },
    );
    const found = keptIn(root).map((path) => path.slice(root.length + 1));
    expect(found.sort()).toEqual(["a/b/c/.git", "app/.git", "app/part/.git", "notes", "store"]);
    const kept = ["app/.git", "app", "a/b/.git"].map((path) => join(root, path));
    expect(pinned(root, kept).map(([path, only]) => [path.slice(root.length + 1), only])).toEqual([
      ["a", false],
      ["a/b", false],
      ["a/b/.git", true],
      ["app", true],
    ]);
    expect(pinned(root, [root])).toEqual([[root, true]]);
  });
});

linux("what stands behind a wall is told apart by its disk and its folder there", () => {
  const outside = [
    "28 1 8:2 / / rw - ext4 /dev/sda2 rw",
    "40 28 8:17 /@home /home rw shared:20 - btrfs /dev/sdb1 rw",
  ].join("\n");
  const place = placesIn(outside);
  const meant = { "/home/kim/my notes": place("/home/kim/my notes"), "/srv/x": place("/srv/x") };
  expect(meant).toEqual({
    "/home/kim/my notes": "8:17 /@home/kim/my notes",
    "/srv/x": "8:2 /srv/x",
  });
  const behind = (notes: string) =>
    [
      "90 80 0:55 / / rw - tmpfs tmpfs rw",
      `91 90 8:17 /@home/kim/${notes} /home/kim/my\\040notes ro - btrfs /dev/sdb1 rw`,
      "92 90 8:2 /srv/x /srv/x rw - ext4 /dev/sda2 rw",
    ].join("\n");
  expect(notAsMeant(meant, behind("my\\040notes"))).toBeNull();
  expect(notAsMeant(meant, behind(".ssh"))).toBe("/home/kim/my notes");
  expect(notAsMeant(meant, outside)).toBe("/home/kim/my notes");
});

test("a folder that is closed, or is a file, holds no repository", async () => {
  const root = await folder(["a.txt"]);
  await mkdir(join(root, "empty"));
  expect(keptIn(join(root, "a.txt"))).toEqual([]);
  expect(keptIn(join(root, "gone"))).toEqual([]);
});
