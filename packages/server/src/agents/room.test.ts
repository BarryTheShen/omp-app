import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { bytesIn, DiskRoom, diskOf } from "./room";

const GB = 1e9;
const MINUTE = 60_000;

/** A disk and folders of the test's own. */
function rig(disk: { bytes: number; free: number }) {
  const folders = new Map<string, number>();
  const at = { now: 0, measured: 0 };
  const room = new DiskRoom({
    folder: "/agents",
    now: () => at.now,
    disk: async () => disk,
    measure: async (measured) => {
      at.measured += 1;
      const bytes = measured.map((folder) => folders.get(folder) ?? null);
      return bytes.includes(null)
        ? null
        : bytes.reduce<number>((all, each) => all + (each ?? 0), 0);
    },
  });
  return { room, disk, folders, at };
}

const job = (id: string, folders = ["/a"], memory: string | null = null) => ({
  id,
  folders,
  memory,
});

const left: string[] = [];
afterEach(async () => {
  for (const folder of left.splice(0)) await removeTree(folder);
});

describe("the agents' room on the disk", () => {
  test("no job begins with less than 10 GB free, or a twentieth of a small disk", async () => {
    const { room, disk } = rig({ bytes: 500 * GB, free: 10 * GB });
    expect(await room.short()).toBeNull();
    disk.free = 9.44 * GB;
    expect(await room.short()).toBe(
      "The disk has only 9.4 GB left. It begins once 10 GB are free.",
    );
    disk.bytes = 100 * GB;
    expect(await room.short()).toBeNull();
    disk.free = 4.9 * GB;
    expect(await room.short()).toContain("once 5 GB are free");
  });

  test("at half of that every job at work stops", async () => {
    const { room, disk, folders } = rig({ bytes: 500 * GB, free: 5 * GB });
    folders.set("/a", GB);
    const working = [job("1"), job("2")];
    expect((await room.tooMuch(working)).size).toBe(0);
    disk.free = 4.9 * GB;
    const why = "The disk has only 4.9 GB left.";
    expect([...(await room.tooMuch(working))]).toEqual([
      ["1", why],
      ["2", why],
    ]);
  });

  test("a job stops once its folder grew by more than 10 GB, and goes on from there at the person's word", async () => {
    const { room, folders, at } = rig({ bytes: 500 * GB, free: 200 * GB });
    const working = [job("1")];
    const look = async () => {
      at.now += 6 * MINUTE;
      return (await room.tooMuch(working)).get("1");
    };
    folders.set("/a", 30 * GB);
    expect(await look()).toBeUndefined();
    folders.set("/a", 40 * GB);
    expect(await look()).toBeUndefined();
    folders.set("/a", 40.5 * GB);
    expect(await look()).toBe("Its folder grew by 10.5 GB in this job, and 10 GB is the most.");
    expect(await look()).toBeUndefined();
    folders.set("/a", 50 * GB);
    expect(await look()).toBeUndefined();
    folders.set("/a", 51 * GB);
    expect(await look()).toContain("grew by 10.5 GB");
  });

  test("what a job writes to its chats counts as its folder does", async () => {
    const { room, folders, at } = rig({ bytes: 500 * GB, free: 200 * GB });
    const working = [job("1", ["/a", "/chats"])];
    folders.set("/a", GB).set("/chats", GB);
    expect((await room.tooMuch(working)).size).toBe(0);
    at.now += 6 * MINUTE;
    folders.set("/a", 6 * GB).set("/chats", 7 * GB);
    expect((await room.tooMuch(working)).get("1")).toContain("grew by 11 GB");
  });

  test("a job stops at the next look when its chat fills the memory its sockets lie in", async () => {
    const { room, folders, at } = rig({ bytes: 500 * GB, free: 200 * GB });
    const working = [job("1", ["/a"], "/run/1.d")];
    folders.set("/a", GB).set("/run/1.d", 0.1 * GB);
    expect((await room.tooMuch(working)).size).toBe(0);
    at.now += MINUTE;
    folders.set("/run/1.d", 2 * GB);
    expect((await room.tooMuch(working)).get("1")).toBe(
      "It keeps 2 GB in the computer's memory, in its folder for sockets, and 0.1 GB is the most.",
    );
  });

  test("a folder is measured every five minutes, and what cannot be measured stops nothing", async () => {
    const { room, folders, at } = rig({ bytes: 500 * GB, free: 200 * GB });
    const working = [job("1")];
    folders.set("/a", GB);
    for (let minute = 0; minute < 10; minute += 1) {
      at.now = minute * MINUTE;
      expect((await room.tooMuch(working)).size).toBe(0);
    }
    expect(at.measured).toBe(2);
    folders.clear();
    at.now = 20 * MINUTE;
    expect((await room.tooMuch(working)).size).toBe(0);
    expect(at.measured).toBe(3);
    // Nor is it counted over and over, or forgotten how much there was at the start.
    at.now = 21 * MINUTE;
    expect((await room.tooMuch(working)).size).toBe(0);
    expect(at.measured).toBe(3);
    folders.set("/a", 12 * GB);
    at.now = 25 * MINUTE;
    expect((await room.tooMuch(working)).get("1")).toContain("grew by 11 GB");
  });

  test("a real disk and a real folder", async () => {
    const folder = await mkdtemp(join(tmpdir(), "room-"));
    left.push(folder);
    await writeFile(join(folder, "3 MB"), crypto.getRandomValues(new Uint8Array(3 * 65_536)));
    const disk = await diskOf(folder);
    expect(disk.free).toBeGreaterThan(0);
    expect(disk.bytes).toBeGreaterThan(disk.free);
    // A folder that is not there yet adds nothing: a new agent has no chats before its first job.
    const bytes = await bytesIn([folder, join(folder, "../nothing here")]);
    expect(bytes).toBeGreaterThanOrEqual(3 * 65_536);
    expect(bytes).toBeLessThan(400_000);
  });
});
