import { expect, test } from "bun:test";
import "./fakeReactNative";
import { useStripPhotos } from "../src/stripPhotos";
import { Part } from "./threads/hooks";

/** The row over a box; each photo's file comes when the test says so. */
function strip() {
  const box = new Set<string>();
  const files = new Map<string, ReturnType<typeof Promise.withResolvers<string>>>();
  let making = 0;
  let most = 0;
  const drawn = () =>
    useStripPhotos<{ id: string }, string>({
      attachedKeys: new Set(box),
      fetch: ({ id }) => {
        const file = Promise.withResolvers<string>();
        files.set(id, file);
        return file.promise;
      },
      add: async (_, file, wanted) => {
        making += 1;
        most = Math.max(most, making);
        await Bun.sleep(1);
        making -= 1;
        if (!wanted()) return null;
        box.add(`key of ${file}`);
        return `key of ${file}`;
      },
      remove: (key) => box.delete(key),
    });
  const row = new Part(drawn);
  return {
    row,
    box,
    most: () => most,
    tap: async (id: string) => {
      void row.now.toggle({ id });
      await Bun.sleep(0);
    },
    comes: async (...ids: string[]) => {
      for (const id of ids) files.get(id)?.resolve(id);
      await Bun.sleep(10);
      row.becomes(drawn);
    },
    fails: async (id: string) => {
      files.get(id)?.reject(new Error("iCloud did not answer"));
      await Bun.sleep(1);
    },
  };
}

test("photos tapped one after another all come, a slow one holding up no other, made ready one at a time", async () => {
  const { row, box, most, tap, comes } = strip();
  for (const id of ["slow", "a", "b"]) await tap(id);
  expect([...row.now.adding]).toEqual(["slow", "a", "b"]);
  await comes("a", "b");
  expect(row.now.attached).toEqual(["a", "b"]);
  expect([...row.now.adding]).toEqual(["slow"]);
  await comes("slow");
  expect(row.now.attached).toEqual(["a", "b", "slow"]);
  expect([...box]).toEqual(["key of a", "key of b", "key of slow"]);
  expect(most()).toBe(1);
});

test("a second tap takes a photo off, also while it is on its way, and one that failed can be tapped again", async () => {
  const { row, box, tap, comes, fails } = strip();
  await tap("a");
  await tap("a");
  expect(row.now.adding.size).toBe(0);
  await comes("a");
  expect(box.size).toBe(0);

  await tap("b");
  await fails("b");
  expect(row.now.problem).toBe("iCloud did not answer");
  await tap("b");
  expect(row.now.problem).toBeNull();
  await comes("b");
  expect(row.now.attached).toEqual(["b"]);
  await tap("b");
  await comes();
  expect(row.now.attached).toEqual([]);
});
