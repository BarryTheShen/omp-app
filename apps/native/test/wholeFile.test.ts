import { beforeEach, expect, test } from "bun:test";
import { files } from "./fakeFiles";

const { File } = await import("expo-file-system");
const { deleteWhole, readWhole, writeWhole } = await import("../src/wholeFile");
const { keptEdit, keepEdit } = await import("../src/fileEdits");

const file = () => new File("file:///documents/kept.json");
beforeEach(() => files.clear());

test("a file whose app was ended in the middle of a write still holds what it held", async () => {
  await writeWhole(file(), "the first words");
  // Half of the next ones, beside it.
  files.set("documents/kept.json.new", "the sec");
  expect(readWhole(file())).toBe("the first words");
  await writeWhole(file(), "the second words");
  expect(readWhole(file())).toBe("the second words");
  expect([...files.keys()]).toEqual(["documents/kept.json"]);
});

test("ended after the old one went and before the new one came, the new one is read", () => {
  files.set("documents/kept.json.new", "the second words");
  expect(readWhole(file())).toBe("the second words");
  deleteWhole(file());
  expect(readWhole(file())).toBeNull();
});

test("an edit not saved is one of these", async () => {
  await keepEdit("/work" as never, "notes.md" as never, { text: "changed", base: null });
  const [key] = [...files.keys()];
  files.set(`${key}.new`, files.get(key ?? "") ?? "");
  files.delete(key ?? "");
  expect(await keptEdit("/work" as never, "notes.md" as never)).toMatchObject({ text: "changed" });
});
