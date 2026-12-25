/** The pictures text names by their path, as the phone loads and keeps them (`pictures`). */
import { beforeEach, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type FolderPath,
  type WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { files, phone } from "./fakeFiles";
import "./fakeReactNative";

const { forgetReadPictures, pictureFile, pictureKept, pictureNow } = await import(
  "../src/pictures"
);

const ORIGIN = "https://server.test";
const FOLDER = "/work" as FolderPath;
const at = (path: string) => path as WorkspaceRelativePath;
const kept = (path: string) => pictureKept(ORIGIN, FOLDER, at(path));

/** A server whose folder holds these files; `calls` says what was asked. */
function server(folder: Record<string, { size: number; modifiedMs: number }>) {
  const calls: string[] = [];
  const statOf = (path: string) => {
    const stat = folder[path];
    if (stat === undefined)
      throw new AppFailure({ code: "not_found", message: `${path} is gone`, retryable: false });
    return stat;
  };
  const port = {
    stat: async ({ path }: { path: string }) => {
      calls.push(`stat ${path}`);
      return statOf(path);
    },
    open: async ({ path, most }: { path: string; most: number }) => {
      calls.push(`open ${path}`);
      const stat = statOf(path);
      return stat.size <= most ? { stat, bytes: "c21hbGw=" } : { stat };
    },
    downloadLink: async ({ path }: { path: string }) => {
      calls.push(`link ${path}`);
      return { path: `/download/${path}`, name: path, size: folder[path]?.size ?? 0 };
    },
  };
  phone.download = async (url, { Range = "" }) => {
    calls.push(`download ${url}`);
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(Range) ?? [];
    return new Uint8Array(Number(to) - Number(from) + 1);
  };
  const client = { port: () => port, hasCapability: () => true } as unknown as AppClient;
  return { calls, now: (path: string) => pictureNow(client, ORIGIN, FOLDER, at(path)) };
}

beforeEach(() => {
  files.clear();
  forgetReadPictures();
});

test("a small picture comes with its file's answer, a longer one by a link of its own, each once", async () => {
  const { calls, now } = server({
    "small.png": { size: 900, modifiedMs: 1 },
    "long.jpg": { size: 300_000, modifiedMs: 1 },
  });
  const [small, long, again] = await Promise.all([
    now("small.png"),
    now("long.jpg"),
    now("long.jpg"),
  ]);
  expect(calls).toEqual([
    "open small.png",
    "open long.jpg",
    "link long.jpg",
    "download https://server.test/download/long.jpg",
  ]);
  expect(small.uri).toEndWith(".png");
  expect(long).toEqual({ uri: again.uri, width: 1200, height: 600 });
  expect(files.get(long.uri.slice("file:///".length))?.length).toBe(300_000);
});

test("one seen before is there at the next start, and only a newer version is loaded", async () => {
  const folder = { "look.jpg": { size: 300_000, modifiedMs: 1 } };
  const { calls, now } = server(folder);
  const first = await now("look.jpg");
  forgetReadPictures();
  expect(kept("look.jpg")).toEqual(first);
  // Its file's screen has it as well, with the file's version, which says whether it is still that.
  expect(pictureFile(ORIGIN, FOLDER, at("look.jpg"))).toEqual({
    stat: { size: 300_000, modifiedMs: 1 } as WorkspaceStatResult,
    uri: first.uri,
  });
  calls.length = 0;
  expect(await now("look.jpg")).toEqual(first);
  // Asked about once, whether it is still the same; back in view a moment later, not again.
  await now("look.jpg");
  expect(calls).toEqual(["stat look.jpg"]);

  folder["look.jpg"] = { size: 300_000, modifiedMs: 2 };
  forgetReadPictures();
  const second = await now("look.jpg");
  expect(second.uri).not.toBe(first.uri);
  expect(kept("look.jpg")).toEqual(second);
  // The version before leaves the phone.
  expect(files.has(first.uri.slice("file:///".length))).toBe(false);
});

test("one that is gone or too long says so, and one iOS took from the cache is not shown as kept", async () => {
  const { calls, now } = server({
    "a.png": { size: 900, modifiedMs: 1 },
    "scan.png": { size: 40 * 1024 * 1024, modifiedMs: 1 },
  });
  await expect(now("b.png")).rejects.toThrow("b.png is gone");
  calls.length = 0;
  await expect(now("scan.png")).rejects.toThrow("This picture is 40 MB. Tap to open it.");
  expect(calls).toEqual(["open scan.png"]);
  const { uri } = await now("a.png");
  files.delete(uri.slice("file:///".length));
  expect(kept("a.png")).toBeNull();
});
