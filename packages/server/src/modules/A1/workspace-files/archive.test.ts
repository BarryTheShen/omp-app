import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { FolderPath, WorkspaceArchiveResult, WorkspaceRelativePath } from "@omp-app/contracts";
import { zipOf } from "../../../../test/fixtures/zip";
import { listArchive } from "./archive";

const at = (path: string) => WorkspaceRelativePath.parse(path);
let scratch: string;
let folder: FolderPath;

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), "omp-app-archive-"));
  await mkdir(join(scratch, "folder"));
  folder = FolderPath.parse(join(scratch, "folder"));
});
afterEach(() => rm(scratch, { recursive: true, force: true }));

/** What is listed of an archive of these bytes, as the contract lets it through. */
async function list(name: string, bytes: Uint8Array, within?: number) {
  await writeFile(join(folder, name), bytes);
  return WorkspaceArchiveResult.parse(await listArchive({ folder, path: at(name) }, within));
}
async function namesIn(name: string, bytes: Uint8Array): Promise<readonly string[]> {
  const listed = await list(name, bytes);
  if (listed.state !== "listed") throw new Error(listed.state);
  return listed.entries.map(({ path }) => path);
}

/** A TAR made by this computer's `tar`, of a folder with these files, each of 2026-12-26 10:30 UTC. */
async function tarOf(files: Readonly<Record<string, string>>, ...how: string[]): Promise<Buffer> {
  const from = join(scratch, "from");
  await rm(from, { recursive: true, force: true });
  for (const [name, content] of Object.entries(files)) {
    await mkdir(join(from, name, ".."), { recursive: true });
    await writeFile(join(from, name), content);
    await utimes(join(from, name), CHANGED / 1000, CHANGED / 1000);
  }
  const made = Bun.spawnSync(["tar", "-c", "-C", from, ...how, ...Object.keys(files)]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  return Buffer.from(made.stdout);
}
const CHANGED = Date.UTC(2026, 11, 26, 10, 30);
const LONG = `${"deep/".repeat(30)}${"name".repeat(40)}.txt`;

describe("what is inside an archive", () => {
  test("a ZIP: names, sizes, times and folders", async () => {
    const zip = zipOf([
      ["docs/", ""],
      ["docs/plan.md", "hello"],
      ["数据.csv", "a,b"],
    ]);
    const modifiedMs = new Date(2026, 11, 26, 10, 30).getTime();
    expect(await list("a.zip", zip)).toEqual({
      state: "listed",
      more: false,
      entries: [
        { path: "docs/", size: 0, modifiedMs, directory: true },
        { path: "docs/plan.md", size: 5, modifiedMs },
        { path: "数据.csv", size: 3, modifiedMs },
      ],
    });
    // A comment behind it, and a program before it.
    const inside = Buffer.concat([Buffer.from("#!/bin/sh\n"), zip, Buffer.from("PK, a comment")]);
    expect(await namesIn("b.ZIP", inside)).toHaveLength(3);
    expect(await namesIn("old.zip", zipOf([[Buffer.from("caf\xe9.txt", "latin1"), ""]]))).toEqual([
      "café.txt",
    ]);
    expect(await namesIn("none.zip", zipOf([]))).toEqual([]);
  });

  test("a TAR and a TAR.GZ of every format: names, long ones too, sizes and times", async () => {
    const files = { "a.txt": "12345", "docs/数据.csv": "x".repeat(3_000), [LONG]: "long" };
    // The tar of macOS and of Windows calls it otherwise.
    const { stdout } = Bun.spawnSync(["tar", "--version"]);
    const gnu = stdout.includes("GNU tar") ? "gnu" : "gnutar";
    for (const format of [gnu, "pax", "ustar"]) {
      const names = format === "ustar" ? { "a.txt": "12345", "docs/b.csv": "x" } : files;
      const tar = await tarOf(names, `--format=${format}`);
      const entries = Object.entries(names).map(([path, content]) => ({
        path,
        size: Buffer.byteLength(content),
        modifiedMs: CHANGED,
      }));
      const listed = { state: "listed" as const, more: false, entries };
      expect(await list("a.tar", tar)).toEqual(listed);
      expect(await list("a.tar.gz", gzipSync(tar))).toEqual(listed);
      expect(await list("a.TGZ", gzipSync(tar))).toEqual(listed);
    }
    expect(await namesIn("folder.tar", await tarOf({ "docs/a": "" }, "docs"))).toContain("docs/");
  });

  test("names are only read: what leads out of a folder is a name, and what hides letters shows", async () => {
    const zip = zipOf([
      ["../../outside.txt", "x"],
      ["/etc/passwd", "x"],
      ["line\nbreak\u0000\u001b[31m.txt", "x"],
      ["exe\u202etxt.scr", "x"],
      ["x".repeat(5_000), "x"],
    ]);
    expect(await namesIn("a.zip", zip)).toEqual([
      "../../outside.txt",
      "/etc/passwd",
      "line\ufffdbreak\ufffd\ufffd[31m.txt",
      "exe\ufffdtxt.scr",
      "x".repeat(1_000),
    ]);
  });

  test("of 100,000 names the first 10,000, and that there are more", async () => {
    const zip = zipOf(Array.from({ length: 100_000 }, (_, index) => [`f${index}`, ""] as const));
    const listed = await list("many.zip", zip);
    expect(listed).toMatchObject({ state: "listed", more: true });
    expect(listed.state === "listed" && listed.entries).toHaveLength(10_000);
    const exact = zipOf(Array.from({ length: 10_000 }, (_, index) => [`f${index}`, ""] as const));
    expect(await list("exact.zip", exact)).toMatchObject({ more: false });
    // Long names: fewer, so that one answer stays small enough to send.
    const long = zipOf(
      Array.from({ length: 3_000 }, (_, index) => [`${"x".repeat(900)}${index}`, ""] as const),
    );
    expect((await namesIn("long.zip", long)).length).toBeLessThan(1_200);
  });

  test("a damaged one says so", async () => {
    const zip = zipOf([["a.txt", "hello"]]);
    const tar = await tarOf({ "a.txt": "x".repeat(3_000), "b.txt": "y" });
    const damaged = { state: "damaged" } as const;
    expect(await list("empty.zip", Buffer.alloc(0))).toEqual(damaged);
    expect(await list("cut.zip", zip.subarray(0, zip.length - 30))).toEqual(damaged);
    const broken = Buffer.from(zip);
    broken.writeUInt32LE(0xfffffff0, zip.length - 10);
    expect(await list("length.zip", broken)).toEqual(damaged);
    broken.writeUInt32LE(47, zip.length - 10);
    expect(await list("entry.zip", broken)).toEqual(damaged);
    expect(await list("text.tar", Buffer.from("no archive".repeat(100)))).toEqual(damaged);
    expect(await list("cut.tar", tar.subarray(0, 2_000))).toEqual(damaged);
    // A long name stands before its file as `30 path=…`: here without the space that ends its length.
    const long = await tarOf({ [LONG]: "long" }, "--format=pax");
    for (let place = 512; place < 1_024; place += 1) if (long[place] === 0x20) long[place] = 0x78;
    expect(await list("long.tar", long)).toEqual(damaged);
    expect(await list("text.tgz", Buffer.from("no archive"))).toEqual(damaged);
    const packed = gzipSync(tar);
    expect(await list("cut.tgz", packed.subarray(0, packed.length >> 1))).toEqual(damaged);
    expect(await list("empty.tgz", Buffer.alloc(0))).toEqual(damaged);
  });

  test("a file that unpacks for ever ends with its time", async () => {
    const head = await tarOf({ "large.bin": "" });
    // It says that it holds 8 GB, and does.
    const large = Buffer.from(head.subarray(0, 512));
    large.write("77777777777\0", 124, "latin1");
    large.write("        ", 148, "latin1");
    const sum = large.reduce((total, byte) => total + byte, 0);
    large.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "latin1");
    const packed = Buffer.concat([gzipSync(large), ...Array.from({ length: 64 }, () => ZEROS)]);
    const began = performance.now();
    expect(await list("large.tgz", packed, 200)).toEqual({
      state: "listed",
      entries: [],
      more: true,
    });
    expect(performance.now() - began).toBeLessThan(1_500);
  });

  test("only an archive, and only one of the folder", async () => {
    await writeFile(join(scratch, "outside.zip"), zipOf([]));
    await symlink(join(scratch, "outside.zip"), join(folder, "link.zip"));
    await writeFile(join(folder, "notes.txt"), "notes");
    const codeOf = (path: string) =>
      listArchive({ folder, path: at(path) }).then(
        () => "none",
        (failure) => (failure as { appError?: { code?: string } }).appError?.code,
      );
    expect(await codeOf("link.zip")).toBe("permission");
    expect(await codeOf("notes.txt")).toBe("invalid_args");
  });
});
/** 128 MB of zeros, packed. */
const ZEROS = gzipSync(Buffer.alloc(128 * 1024 * 1024));
