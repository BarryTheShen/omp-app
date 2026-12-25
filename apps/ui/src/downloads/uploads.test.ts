import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { beforeEach, expect, test, vi } from "vitest";

const sends = vi.hoisted(
  () => [] as { path: string; overwrite: boolean; end: (failure?: unknown) => void }[],
);
vi.mock("../panels/files/transfer", () => ({
  failureCode: (failure: { code?: string }) => failure.code ?? null,
  uploadBlob: (
    _files: unknown,
    _folder: string,
    path: string,
    _file: Blob,
    options: { expectedHash?: null },
  ) =>
    new Promise<void>((resolve, reject) => {
      const overwrite = options.expectedHash === undefined;
      const end = (failure?: unknown) => (failure === undefined ? resolve() : reject(failure));
      sends.push({ path, overwrite, end });
    }),
}));
const { Uploads } = await import("./uploads");

const file = (name: string) => new File(["words"], name);
const place = (taken: readonly string[], onSaved = vi.fn()) => ({
  client: { port: () => ({}) } as unknown as AppClient,
  folder: "/work" as FolderPath,
  directory: "docs",
  taken: new Set(taken),
  onSaved,
});
const settled = () => new Promise((resolve) => setTimeout(resolve));
const states = (uploads: InstanceType<typeof Uploads>) =>
  uploads.snapshot().map(({ name, state }) => `${name} ${state}`);

beforeEach(() => {
  sends.length = 0;
});

test("the names that are there are asked about once, before any file goes up", async () => {
  const uploads = new Uploads();
  const started = uploads.start(place(["a.txt", "b.txt"]), [
    file("new.txt"),
    file("a.txt"),
    file("b.txt"),
  ]);
  await settled();
  expect(uploads.question()?.names).toEqual(["a.txt", "b.txt"]);
  expect(sends).toEqual([]);
  uploads.answer("keep");
  await started;
  await settled();
  expect(uploads.question()).toBeNull();
  expect(states(uploads)).toEqual(["new.txt running", "a (1).txt waiting", "b (1).txt waiting"]);
});

test("a file that fails says why and holds up none after it, and can be sent again", async () => {
  const uploads = new Uploads();
  const onSaved = vi.fn();
  await uploads.start(place([], onSaved), [file("a.txt"), file("b.txt")]);
  await settled();
  sends[0]?.end(new Error("No room left"));
  await settled();
  expect(states(uploads)).toEqual(["a.txt failed", "b.txt running"]);
  const failed = uploads.snapshot()[0];
  expect(failed).toMatchObject({ detail: "No room left", again: "retry" });
  sends[1]?.end();
  await settled();
  expect(onSaved).toHaveBeenCalledTimes(1);
  uploads.again(failed?.id ?? 0);
  await settled();
  expect(sends[2]).toMatchObject({ path: "docs/a.txt", overwrite: false });
});

test("a file that appeared there meanwhile is replaced only when asked to", async () => {
  const uploads = new Uploads();
  await uploads.start(place([]), [file("a.txt")]);
  await settled();
  sends[0]?.end({ code: "conflict" });
  await settled();
  const [row] = uploads.snapshot();
  expect(row).toMatchObject({ state: "failed", again: "replace" });
  uploads.again(row?.id ?? 0);
  await settled();
  expect(sends[1]).toMatchObject({ path: "docs/a.txt", overwrite: true });
});

test("a cancelled one that waited is not sent", async () => {
  const uploads = new Uploads();
  await uploads.start(place([]), [file("a.txt"), file("b.txt")]);
  await settled();
  uploads.cancel(uploads.snapshot()[1]?.id ?? 0);
  sends[0]?.end();
  await settled();
  expect(sends).toHaveLength(1);
});
