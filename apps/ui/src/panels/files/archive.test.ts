import { describe, expect, test } from "vitest";
import { archiveRows, archiveTree, openAtFirst } from "./archive";

const all = { has: () => true } as unknown as ReadonlySet<string>;
const shown = (paths: readonly string[], open = all) =>
  archiveRows(
    archiveTree(
      paths.map((path) => ({
        path,
        size: path.endsWith("/") ? 0 : 5,
        ...(path.endsWith("/") ? { directory: true as const, modifiedMs: 7 } : {}),
      })),
    ),
    open,
  ).map(({ node, depth }) => `${"  ".repeat(depth)}${node.name} ${node.size}`);

describe("an archive's names as folders", () => {
  test("folders first, then by name as people sort; a folder's size is all it holds", () => {
    expect(shown(["b10.txt", "b9.txt", "z/", "z/deep/a.txt", "z/b.txt", "empty/"])).toEqual([
      "empty 0",
      "z 10",
      "  deep 5",
      "    a.txt 5",
      "  b.txt 5",
      "b9.txt 5",
      "b10.txt 5",
    ]);
  });

  test("a folder has its time wherever the archive names it", () => {
    const tree = archiveTree([
      { path: "z/a", size: 1 },
      { path: "z/", size: 0, directory: true, modifiedMs: 7 },
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0]).toMatchObject({ name: "z", modifiedMs: 7, size: 1 });
  });

  test("names that lead elsewhere are names", () => {
    expect(shown(["./a", "/etc/passwd", "../../out", "./"])).toEqual([
      ".. 5",
      "  .. 5",
      "    out 5",
      "etc 5",
      "  passwd 5",
      "a 5",
    ]);
  });

  test("closed at first, but for a folder that holds everything", () => {
    const tree = (paths: string[]) => archiveTree(paths.map((path) => ({ path, size: 1 })));
    expect([...openAtFirst(tree(["app/src/a", "app/src/b/c"]))]).toEqual(["app", "app/src"]);
    expect([...openAtFirst(tree(["app/a", "b"]))]).toEqual([]);
    expect(shown(["app/a", "b"], new Set())).toEqual(["app 5", "b 5"]);
  });

  test("thousands of folders in one another are read", () => {
    expect(archiveTree([{ path: `${"a/".repeat(499)}b`, size: 1 }])[0]?.size).toBe(1);
  });
});
