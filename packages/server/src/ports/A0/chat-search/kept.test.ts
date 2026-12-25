import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, open, readdir, rm, stat, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FolderPath, ThreadId } from "@omp-app/contracts";
import { removeTree } from "../../../modules/A1/fs/remove-tree";
import { type Chunk, KeptIndex, type Kind } from "./kept";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => removeTree(dir)));
});

const state = (title: string, tail = "") => ({
  thread: "t" as ThreadId,
  title,
  folder: "/work" as FolderPath,
  doneTo: 7,
  tail,
});
const chunk = (kind: Kind, text: string, ...numbers: number[]): Chunk => ({
  kind,
  text,
  vector: Float32Array.from(numbers),
});
const never = (): boolean => false;

/** What the index holds, as plain values. */
const held = (index: KeptIndex) =>
  Object.fromEntries(
    [...index.chats].map(([file, { chunks, title, tail }]) => [
      file,
      { title, tail, chunks: chunks.map((one) => [one.kind, one.text, ...one.vector]) },
    ]),
  );

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "kept-index-"));
  dirs.push(dir);
  const path = join(dir, "sub", "index.dat");
  const reopen = async (): Promise<KeptIndex> => {
    const index = new KeptIndex(path);
    await index.load(never);
    return index;
  };
  const index = await reopen();
  await index.restart("service");
  return { path, index, reopen };
}

describe("the index's file", () => {
  test("holds each chat as it was kept last: new passages join, words said anew take the place of the old, a chat forgotten is gone", async () => {
    const { index, reopen } = await setup();
    await index.keep(
      "a",
      state("A", "and"),
      [chunk("title", "A", 1, 0), chunk("tail", "and", 0, 1)],
      [],
    );
    await index.keep("b", state("B"), [chunk("title", "Bé 漢", 1, 1)], []);
    await index.keep("gone", state("G"), [chunk("title", "G", 1, 1)], []);
    await index.keep(
      "a",
      state("A", "or"),
      [chunk("passage", "p", 2, 3), chunk("tail", "or", 4, 5)],
      ["tail"],
    );
    await index.forget("gone");
    const wanted = {
      a: {
        title: "A",
        tail: "or",
        chunks: [
          ["title", "A", 1, 0],
          ["passage", "p", 2, 3],
          ["tail", "or", 4, 5],
        ],
      },
      b: { title: "B", tail: "", chunks: [["title", "Bé 漢", 1, 1]] },
    };
    expect(held(index)).toEqual(wanted);
    const again = await reopen();
    expect(again.service).toBe("service");
    expect(held(again)).toEqual(wanted);
    await again.restart("other");
    expect(held(await reopen())).toEqual({});
  });

  test("a last record cut off, or damaged, leaves the chats before it, and the next one follows them", async () => {
    const { path, index, reopen } = await setup();
    await index.keep("a", state("A"), [chunk("title", "A", 1, 0)], []);
    const { size: before } = await stat(path);
    await index.keep("b", state("B"), [chunk("title", "B", 0, 1)], []);
    const { size: after } = await stat(path);
    const spoil = async (at: number, byte: number): Promise<void> => {
      const file = await open(path, "r+");
      await file.write(new Uint8Array([byte]), 0, 1, at);
      await file.close();
    };
    for (const end of [after - 1, before + 13, before + 3]) {
      await truncate(path, end);
      const cut = await reopen();
      expect(Object.keys(held(cut))).toEqual(["a"]);
      expect((await stat(path)).size).toBe(before);
      await cut.keep("b", state("B"), [chunk("title", "B", 0, 1)], []);
      expect(Object.keys(held(await reopen()))).toEqual(["a", "b"]);
    }
    await spoil(after - 2, 99);
    expect(Object.keys(held(await reopen()))).toEqual(["a"]);
    // A length no file has.
    await index.keep("b", state("B"), [chunk("title", "B", 0, 1)], []);
    await spoil(before + 7, 255);
    expect(Object.keys(held(await reopen()))).toEqual(["a"]);
    // Empty pages, as a disk leaves them that lost its power.
    await truncate(path, before + 4_096);
    expect(Object.keys(held(await reopen()))).toEqual(["a"]);
  });

  test("a record that did not get there whole is taken out again, and the index stays as it was", async () => {
    const { path, index, reopen } = await setup();
    await index.keep("a", state("A"), [chunk("title", "A", 1, 0)], []);
    await rm(path);
    await Bun.write(join(path, "in the way"), "");
    await expect(index.keep("b", state("B"), [], [])).rejects.toThrow();
    expect(Object.keys(held(index))).toEqual(["a"]);
    await rm(path, { recursive: true });
    await index.rewrite();
    expect(Object.keys(held(await reopen()))).toEqual(["a"]);
  });

  test("written anew it holds the same, without its past, and goes on from there", async () => {
    const { path, index, reopen } = await setup();
    const many = Array.from({ length: 450 }, (_, n) => chunk("passage", `p${n}`, n, 1));
    await index.keep("long", state("L"), many, []);
    await index.keep("bare", state("B"), [], []);
    for (let n = 0; n < 50; n += 1)
      await index.keep("a", state("A", `t${n}`), [chunk("tail", `t${n}`, n, 0)], ["tail"]);
    const before = held(index);
    const { size } = await stat(path);
    await index.tidy();
    expect((await stat(path)).size).toBe(size);
    await index.rewrite();
    expect((await stat(path)).size).toBeLessThan(size);
    expect(held(await reopen())).toEqual(before);
    await index.keep("b", state("B"), [chunk("title", "B", 0, 1)], []);
    const again = await reopen();
    expect(Object.keys(held(again))).toEqual(["long", "bare", "a", "b"]);
    expect(again.chats.get("long")?.chunks).toHaveLength(450);
    expect(await readdir(join(path, ".."))).toEqual(["index.dat"]);
  });
});
