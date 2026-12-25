import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { MAX_FILE_CHUNK_BYTES } from "@omp-app/contracts";
import { removeTree } from "../fs/remove-tree";
import { listEntries, openSmall, readChunk, statPath } from "./read";

let scratch: string;
let folder: FolderPath;
const path = (text: string) => text as WorkspaceRelativePath;
const codeOf = (failure: unknown) => (failure as { appError?: { code?: string } }).appError?.code;
const failureCode = (call: Promise<unknown>) => call.then(() => "none", codeOf);

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "omp-app-workspace-files-"));
  folder = join(scratch, "folder") as FolderPath;
  await mkdir(join(folder, "docs"), { recursive: true });
  await mkdir(join(scratch, "outside"));
  await writeFile(join(scratch, "outside", "secret.txt"), "not yours");
  await writeFile(join(folder, "docs", "inside.txt"), "yours");
  await symlink(join(folder, "docs", "inside.txt"), join(folder, "link-in"));
  await symlink(join(scratch, "outside", "secret.txt"), join(folder, "link-out"));
  await symlink(join(scratch, "outside"), join(folder, "dir-out"));
});

afterAll(async () => {
  await removeTree(scratch);
});

describe("the Files panel's reading (#2782)", () => {
  test("a symlink to outside the folder is listed but never followed; one inside is read through", async () => {
    const { entries } = await listEntries({ folder, showIgnored: false });
    const linkOut = entries.find((entry) => entry.name === "link-out");
    const linkIn = entries.find((entry) => entry.name === "link-in");
    expect(linkOut).toMatchObject({ kind: "symlink", targetInside: false });
    expect(linkIn).toMatchObject({ kind: "symlink", targetInside: true });

    expect(
      await failureCode(readChunk({ folder, path: path("link-out"), offset: 0, length: 64 })),
    ).toBe("permission");
    expect(await failureCode(statPath({ folder, path: path("link-out") }))).toBe("permission");
    const read = await readChunk({ folder, path: path("link-in"), offset: 0, length: 64 });
    expect(Buffer.from(read.bytes, "base64").toString()).toBe("yours");
  });

  test("a path whose directory leads out of the folder through a symlink is refused", async () => {
    expect(
      await failureCode(
        readChunk({ folder, path: path("dir-out/secret.txt"), offset: 0, length: 64 }),
      ),
    ).toBe("permission");
    expect(
      await failureCode(listEntries({ folder, path: path("dir-out"), showIgnored: false })),
    ).toBe("permission");
  });

  // Windows has no FIFOs (named pipes there are not files in a folder).
  test.skipIf(process.platform === "win32")(
    "a FIFO is refused at once, not waited on",
    async () => {
      const fifo = join(folder, "pipe");
      const made = Bun.spawnSync(["mkfifo", fifo]);
      expect(made.exitCode).toBe(0);
      const started = performance.now();
      expect(
        await failureCode(readChunk({ folder, path: path("pipe"), offset: 0, length: 64 })),
      ).toBe("invalid_args");
      expect(performance.now() - started).toBeLessThan(1000);
      const { entries } = await listEntries({ folder, showIgnored: false });
      expect(entries.find((entry) => entry.name === "pipe")?.kind).toBe("other");
      await rm(fifo);
    },
  );

  test("a 3 MiB binary read in chunks is the same file, byte for byte", async () => {
    const bytes = randomBytes(3 * 1024 * 1024);
    await writeFile(join(folder, "blob.bin"), bytes);
    const chunks: Buffer[] = [];
    for (let offset = 0; offset < bytes.length; offset += MAX_FILE_CHUNK_BYTES) {
      const read = await readChunk({
        folder,
        path: path("blob.bin"),
        offset,
        length: MAX_FILE_CHUNK_BYTES,
      });
      expect(read.size).toBe(bytes.length);
      chunks.push(Buffer.from(read.bytes, "base64"));
    }
    const whole = createHash("sha256").update(Buffer.concat(chunks)).digest("hex");
    expect(whole).toBe(createHash("sha256").update(bytes).digest("hex"));
    const stat = await statPath({ folder, path: path("blob.bin") });
    expect(stat).toMatchObject({ kind: "file", size: bytes.length, hash: whole });
  });

  test("a small file opens in one answer: text as text with every byte of it, the rest as base64, a longer one as its stat", async () => {
    const marked = "\ufeffeins\nzwei ä\n";
    await writeFile(join(folder, "docs", "marked.md"), marked);
    const text = await openSmall({ folder, path: path("docs/marked.md"), most: 1024 });
    expect(text).toMatchObject({ text: marked, stat: { mediaType: "text/markdown" } });
    expect(text.stat).toEqual(await statPath({ folder, path: path("docs/marked.md") }));

    const picture = randomBytes(900);
    picture[0] = 0xff;
    await writeFile(join(folder, "docs", "picture.png"), picture);
    const binary = await openSmall({ folder, path: path("docs/picture.png"), most: 1024 });
    expect(binary.text).toBeUndefined();
    expect(Buffer.from(binary.bytes ?? "", "base64").equals(picture)).toBe(true);
    const longer = await openSmall({ folder, path: path("docs/picture.png"), most: 899 });
    expect(longer).toEqual({ stat: binary.stat });
    // One no viewer shows opens as its name and size: 70 KB of it would only hold that up.
    await writeFile(join(folder, "docs", "data.zip"), Buffer.alloc(70_000, 0xff));
    const zip = await openSmall({ folder, path: path("docs/data.zip"), most: 100_000 });
    expect(Object.keys(zip)).toEqual(["stat"]);

    expect((await openSmall({ folder, path: path("docs"), most: 1024 })).stat.kind).toBe(
      "directory",
    );
    expect(await failureCode(openSmall({ folder, path: path("link-out"), most: 1024 }))).toBe(
      "permission",
    );
  });

  test("a list puts directories first, then names in people's order; ignored names only when asked; truncated past the limit", async () => {
    const sorted = join(folder, "sorted");
    await mkdir(join(sorted, "zdir"), { recursive: true });
    await mkdir(join(sorted, "node_modules"));
    for (const name of ["b10.txt", "b2.txt", "A.txt"]) await writeFile(join(sorted, name), name);

    const plain = await listEntries({ folder, path: path("sorted"), showIgnored: false });
    expect(plain.entries.map((entry) => entry.name)).toEqual([
      "zdir",
      "A.txt",
      "b2.txt",
      "b10.txt",
    ]);
    expect(plain.truncated).toBe(false);

    const all = await listEntries({ folder, path: path("sorted"), showIgnored: true });
    expect(all.entries.find((entry) => entry.name === "node_modules")).toMatchObject({
      kind: "directory",
      ignored: true,
    });

    const capped = await listEntries({ folder, path: path("sorted"), showIgnored: false }, 2);
    expect(capped.entries.map((entry) => entry.name)).toEqual(["zdir", "A.txt"]);
    expect(capped.truncated).toBe(true);
    // The total counts what the cut left out too (#2799).
    expect(capped.total).toBe(4);
  });

  test("a list with a match holds only the names with it, whatever their case, and counts them (#2799)", async () => {
    const many = join(folder, "many");
    await mkdir(join(many, "Notes-dir"), { recursive: true });
    for (const name of ["notes.md", "NOTES-old.txt", "plan.md"])
      await writeFile(join(many, name), name);

    const found = await listEntries({
      folder,
      path: path("many"),
      showIgnored: false,
      match: "noTes",
    });
    expect(found.entries.map((entry) => entry.name).sort()).toEqual(
      ["Notes-dir", "notes.md", "NOTES-old.txt"].sort(),
    );
    expect(found).toMatchObject({ truncated: false, total: 3 });

    const cut = await listEntries(
      { folder, path: path("many"), showIgnored: false, match: "noTes" },
      2,
    );
    expect(cut.entries).toHaveLength(2);
    expect(cut).toMatchObject({ truncated: true, total: 3 });
  });

  test("stat names a file's media type from its name, and a directory has no hash", async () => {
    await writeFile(join(folder, "notes.md"), "# Notes");
    expect(await statPath({ folder, path: path("notes.md") })).toMatchObject({
      kind: "file",
      mediaType: "text/markdown",
    });
    expect(await statPath({ folder, path: path("docs") })).toMatchObject({
      kind: "directory",
      hash: null,
    });
    expect(await failureCode(statPath({ folder, path: path("nothing-here.txt") }))).toBe(
      "not_found",
    );
  });
});
