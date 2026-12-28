/** Unsaved changes of files, over an app that ends (`fileEdits`). */
import { expect, test } from "bun:test";
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { phone } from "./fakeFiles";

const { boxAfterRead, dropEdit, hasUnsaved, keepEdit, keptEdit, markUnsaved } = await import(
  "../src/fileEdits"
);
const folder = "/work" as FolderPath;
const path = "src/a.ts" as WorkspaceRelativePath;

test("changes not saved are there again for that file alone, with the version they were made from", async () => {
  await keepEdit(folder, path, { text: "one", base: "h1" });
  await keepEdit(folder, path, { text: "two 中", base: "h1" });
  expect(await keptEdit(folder, path)).toMatchObject({ text: "two 中", base: "h1" });
  expect(await keptEdit("/other" as FolderPath, path)).toBeNull();
  expect(await keptEdit(folder, "src/b.ts" as WorkspaceRelativePath)).toBeNull();
});

test("saved or let go they do not come back, not even by a write that was under way", async () => {
  phone.writesLater = true;
  try {
    void keepEdit(folder, path, { text: "late", base: null });
    void dropEdit(folder, path);
    expect(await keptEdit(folder, path)).toBeNull();
  } finally {
    phone.writesLater = false;
  }
});

test("the app knows whether a file with unsaved changes is open", () => {
  const saved = markUnsaved({});
  expect(hasUnsaved()).toBe(true);
  saved();
  expect(hasUnsaved()).toBe(false);
});

test("a file changed on disk as Edit was pressed: the box takes it, or keeps what was typed", () => {
  expect(boxAfterRead({ draft: "old", dirty: false }, "new")).toEqual({ draft: "new" });
  expect(boxAfterRead({ draft: "old, and mine", dirty: true }, "new")).toBe("typed");
  // Not being edited, or no text any more.
  expect(boxAfterRead({ draft: null, dirty: false }, "new")).toEqual({ draft: null });
  expect(boxAfterRead({ draft: "old", dirty: false }, null)).toEqual({ draft: null });
});
