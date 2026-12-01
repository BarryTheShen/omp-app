import { describe, expect, test } from "vitest";
import { changedBlocks, filePlace, ReplyChanges } from "./places";

describe("a reference to a file of the project", () => {
  test("names its path and line in the forms replies write", () => {
    expect(filePlace("file:src/a.ts:42")).toEqual({ path: "src/a.ts", line: 42 });
    expect(filePlace("file:src/a.ts:42:7")).toEqual({ path: "src/a.ts", line: 42 });
    expect(filePlace("file:./README.md#L3-L9")).toEqual({ path: "README.md", line: 3, endLine: 9 });
    expect(filePlace("file:docs/a%20b.md")).toEqual({ path: "docs/a b.md" });
  });

  test("is no place outside the project", () => {
    expect(filePlace("file:../secret.txt")).toBeNull();
    expect(filePlace("file:/etc/passwd")).toBeNull();
    expect(filePlace("file:C:\\x.txt")).toBeNull();
    expect(filePlace("siyuan://blocks/20261105162647-ghq0f0w")).toBeNull();
  });
});

describe("what a reply changed in a file", () => {
  test("is each run of changed lines, at its line in the new text", () => {
    const before = "a\nb\nc\nd\ne";
    const after = "a\nB\nc\nd\ne\nf";
    expect(changedBlocks("x.ts", before, after)).toEqual([
      { id: "x.ts:2:0", status: "changed", before: "b", after: "B", uri: "file:x.ts:2" },
      { id: "x.ts:6:1", status: "added", after: "f", uri: "file:x.ts:6" },
    ]);
    expect(changedBlocks("x.ts", "a\nb\nc", "a\nc")).toEqual([
      { id: "x.ts:2:0", status: "removed", before: "b", uri: "file:x.ts:2" },
    ]);
  });

  test("of a new file is the whole file, added", () => {
    expect(changedBlocks("n.md", null, "hello")).toEqual([
      { id: "n.md:1", status: "added", after: "hello", uri: "file:n.md:1" },
    ]);
  });

  test("over several edits of one file is from its first text to its last, and taking it starts over", () => {
    const changes = new ReplyChanges();
    changes.record("x.ts", "one", "two");
    changes.record("x.ts", "two", "three");
    changes.record("y.ts", "same", "same");
    expect(changes.take()).toEqual([
      {
        title: "x.ts",
        uri: "file:x.ts",
        blocks: [
          { id: "x.ts:1:0", status: "changed", before: "one", after: "three", uri: "file:x.ts:1" },
        ],
      },
    ]);
    expect(changes.take()).toEqual([]);
  });
});
