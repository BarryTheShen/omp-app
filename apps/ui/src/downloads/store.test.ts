import type { AppClient } from "@omp-app/client";
import type {
  DeviceEvent,
  FolderPath,
  WorkspaceDownloadLink,
  WorkspaceRelativePath,
} from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import type { OpenedFile } from "../panels/files/openedFiles";
import { type DownloadPlatform, type DownloadRun, Downloads } from "./store";

const folder = "/work" as FolderPath;
const path = "docs/big.bin" as WorkspaceRelativePath;
const link: WorkspaceDownloadLink = {
  path: `/download/${"a".repeat(32)}`,
  name: "big.bin",
  size: 1000,
  mediaType: "application/octet-stream",
  expiresMs: 0,
};
const told: DeviceEvent[] = [];
const stat = { kind: "file", size: 5, modifiedMs: 1, hash: null, mediaType: "text/plain" } as const;
const files = (answer: Promise<WorkspaceDownloadLink>, opened: OpenedFile = { stat }) =>
  ({
    port: () => ({ downloadLink: () => answer, open: async () => opened }),
    hasCapability: () => true,
    noteEvent: (event: DeviceEvent) => told.push(event),
  }) as unknown as AppClient;

/** A platform whose run the test drives: its progress, its end, and whether it was cancelled. */
function driven() {
  const seen: { url?: string; progress?: (got: number) => void; cancelled: boolean } = {
    cancelled: false,
  };
  let end: (value: Awaited<DownloadRun["done"]>) => void = () => {};
  let fail: (reason: unknown) => void = () => {};
  const platform: DownloadPlatform = {
    base: async () => "https://box.example",
    run(url, _link, progress) {
      seen.url = url;
      seen.progress = progress;
      return {
        done: new Promise((resolve, reject) => {
          end = resolve;
          fail = reject;
        }),
        cancel() {
          seen.cancelled = true;
          fail(new Error("Cancelled."));
        },
      };
    },
  };
  return {
    platform,
    seen,
    end: (value: Awaited<DownloadRun["done"]>) => end(value),
    fail: (why: unknown) => fail(why),
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the page's downloads", () => {
  test("a download shows its progress on the server's link, then where it was saved", async () => {
    const run = driven();
    const downloads = new Downloads(() => run.platform);
    const started = downloads.start(files(Promise.resolve(link)), folder, path);
    await tick();
    expect(run.seen.url).toBe(`https://box.example${link.path}`);
    run.seen.progress?.(400);
    expect(downloads.snapshot()).toMatchObject([
      { name: "big.bin", size: 1000, got: 400, state: "running" },
    ]);
    run.end({ state: "saved", detail: "/home/a/Downloads/big.bin" });
    await started;
    expect(downloads.snapshot()).toMatchObject([
      { state: "saved", got: 1000, detail: "/home/a/Downloads/big.bin" },
    ]);
  });

  test("Cancel stops the run and the row says Cancelled, not a failure", async () => {
    const run = driven();
    const downloads = new Downloads(() => run.platform);
    const started = downloads.start(files(Promise.resolve(link)), folder, path);
    await tick();
    const [row] = downloads.snapshot();
    downloads.cancel(row?.id ?? -1);
    await started;
    expect(run.seen.cancelled).toBe(true);
    expect(downloads.snapshot()).toMatchObject([{ state: "cancelled" }]);
  });

  test("a small file, or one that is shown already, is saved from the page, and how long it took is told with its size", async () => {
    const run = driven();
    const saved: string[] = [];
    const platform: DownloadPlatform = {
      ...run.platform,
      save: (bytes, name) => saved.push(`${name}: ${new TextDecoder().decode(bytes)}`),
    };
    const downloads = new Downloads(() => platform);
    const never = new Promise<WorkspaceDownloadLink>(() => undefined);
    told.length = 0;
    await downloads.start(files(never, { stat, text: "hello" }), folder, path);
    await downloads.start(files(never), folder, path, new TextEncoder().encode("shown"));
    expect(saved).toEqual(["big.bin: hello", "big.bin: shown"]);
    expect(downloads.snapshot().map(({ state, got }) => [state, got])).toEqual([
      ["browser", 5],
      ["browser", 5],
    ]);
    expect(told).toMatchObject([
      { type: "wait", name: "files: a download", kb: 1 },
      { type: "wait", name: "files: a download", kb: 1 },
    ]);
    // A longer one goes at its link.
    const long = downloads.start(files(Promise.resolve(link)), folder, path);
    await tick();
    expect(run.seen.url).toBe(`https://box.example${link.path}`);
    run.end({ state: "browser", detail: null });
    await long;
  });

  test("a link the server refuses, or a run that fails, says why in its row", async () => {
    const refused = new Downloads(() => driven().platform);
    await refused.start(
      files(Promise.reject(new Error("docs/big.bin is not a file."))),
      folder,
      path,
    );
    expect(refused.snapshot()).toMatchObject([
      { name: "big.bin", state: "failed", detail: "docs/big.bin is not a file." },
    ]);

    const run = driven();
    const failing = new Downloads(() => run.platform);
    const started = failing.start(files(Promise.resolve(link)), folder, path);
    await tick();
    run.fail(new Error("Could not resolve host"));
    await started;
    expect(failing.snapshot()).toMatchObject([
      { state: "failed", detail: "Could not resolve host" },
    ]);
  });
});
