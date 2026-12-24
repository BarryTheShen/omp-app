/** The folders and files the phone showed last, there at the next launch (`keptFiles`). */
import { beforeEach, expect, test } from "bun:test";
import { FolderPath, WorkspaceListResult, WorkspaceRelativePath } from "@omp-app/contracts";
import { files } from "./fakeFiles";

const { lastSeenFiles } = await import("../src/lastSeenFiles");
const { keepLastSeenIn } = await import("../../ui/src/lastSeen");
const { keepFile, keepList, keptFile, keptList } = await import("../src/keptFiles");

/** The app starts and connects: nothing is in memory. */
const launch = () => keepLastSeenIn(lastSeenFiles("https://one.example"));
const folder = FolderPath.parse("/work/app");
const path = (text: string) => WorkspaceRelativePath.parse(text);
const list = (count: number) =>
  WorkspaceListResult.parse({
    entries: Array.from({ length: count }, (_, at) => ({
      name: `${at}.md`,
      kind: "file",
      size: 3,
      modifiedMs: 1,
      ignored: false,
    })),
    truncated: false,
    total: count,
  });
const text = (words: string) => ({
  stat: {
    kind: "file" as const,
    size: words.length,
    modifiedMs: 1,
    hash: null,
    mediaType: "text/markdown",
  },
  text: words,
});

beforeEach(() => {
  files.clear();
  launch();
});

test("a folder and a text file stand there at the next launch, each folder and each view its own", () => {
  keepList(folder, "docs", false, list(2));
  keepFile(folder, path("docs/a.md"), text("# A"));
  launch();
  expect(keptList(folder, "docs", false)).toEqual(list(2));
  expect(keptList(folder, "docs", true)).toBeNull();
  expect(keptList(folder, "", false)).toBeNull();
  expect(keptFile(folder, path("docs/a.md"))).toEqual(text("# A"));
});

test("a very long list and a long text are read again, and a file that is gone leaves nothing", () => {
  keepList(folder, "", false, list(501));
  expect(keptList(folder, "", false)).toBeNull();
  const file = path("notes.md");
  keepFile(folder, file, text("short"));
  keepFile(folder, file, text("x".repeat(64 * 1024 + 1)));
  expect(keptFile(folder, file)).toBeNull();
  keepFile(folder, file, text("short again"));
  keepFile(folder, file, null);
  launch();
  expect(keptFile(folder, file)).toBeNull();
});

test("a file deep in its folders is kept under a name a phone can write, apart from its neighbour", () => {
  const deep = (name: string) =>
    path(`${"资料/".repeat(12)}${"long-folder-name/".repeat(8)}${name}`);
  keepFile(folder, deep("one.md"), text("one"));
  keepFile(folder, deep("two.md"), text("two"));
  launch();
  expect(keptFile(folder, deep("one.md"))?.text).toBe("one");
  expect(keptFile(folder, deep("two.md"))?.text).toBe("two");
  for (const file of files.keys())
    expect(Buffer.byteLength(file.split("/").at(-1) ?? "")).toBeLessThanOrEqual(255);
});
