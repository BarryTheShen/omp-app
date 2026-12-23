/** A file sent to a chat's folder over a line that drops (`fileTransfer`). */
import { expect, test } from "bun:test";
import { type AppClient, LinkLost } from "@omp-app/client";
import {
  AppFailure,
  type FolderPath,
  MAX_FILE_CHUNK_BYTES,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import "./fakeFiles";
import "./fakeReactNative";

const { readFile, writeBytes } = await import("../src/fileTransfer");

const failure = (code: "not_found" | "conflict" | "permission") =>
  new AppFailure({ code, message: code, retryable: false });
const SIZE = 2 * MAX_FILE_CHUNK_BYTES + 100;
const bytes = new Uint8Array(SIZE).fill(7);

/**
 * A server's uploads. `lose` names the calls, by method and count, whose answer goes with the line though the server
 * did them; `restartsAfter` is such a call after which the server is another one, which knows no upload.
 */
function server(lose: readonly string[] = [], restartsAfter?: string) {
  const uploads = new Map<string, number>();
  const commits = new Map<string, string>();
  const calls: string[] = [];
  const state = { file: null as { size: number; hash: string } | null };
  const counts = new Map<string, number>();
  const answered = async <T>(method: string, answer: () => T): Promise<T> => {
    const count = (counts.get(method) ?? 0) + 1;
    counts.set(method, count);
    calls.push(method);
    const result = answer();
    const call = `${method} ${count}`;
    if (call === restartsAfter) {
      uploads.clear();
      commits.clear();
    }
    if (lose.includes(call) || call === restartsAfter) throw new LinkLost("closed");
    return result;
  };
  const port = {
    beginWrite: () =>
      answered("begin", () => {
        const uploadId = `u${uploads.size + calls.length}`;
        uploads.set(uploadId, 0);
        return { uploadId };
      }),
    writeChunk: ({
      uploadId,
      offset,
      bytes,
    }: Record<"uploadId" | "bytes", string> & { offset: number }) =>
      answered("chunk", () => {
        const received = uploads.get(uploadId);
        if (received === undefined) throw failure("not_found");
        const end = offset + Buffer.from(bytes, "base64").length;
        if (end > received) uploads.set(uploadId, end);
        return { received: Math.max(end, received) };
      }),
    commit: ({ uploadId }: { uploadId: string }) =>
      answered("commit", () => {
        const before = commits.get(uploadId);
        if (before !== undefined) return { hash: before };
        const size = uploads.get(uploadId);
        if (size === undefined) throw failure("not_found");
        uploads.delete(uploadId);
        if (state.file !== null) throw failure("conflict");
        state.file = { size, hash: `h${size}` };
        commits.set(uploadId, state.file.hash);
        return { hash: state.file.hash };
      }),
    stat: async () => {
      if (state.file === null) throw failure("not_found");
      return state.file;
    },
  };
  const client = { port: () => port } as unknown as AppClient;
  const send = () =>
    writeBytes(client, "/work" as FolderPath, "a.bin" as WorkspaceRelativePath, bytes, null);
  return { state, calls, send };
}

test("a piece whose answer the line lost goes again, and the file arrives whole", async () => {
  const { state, calls, send } = server(["begin 1", "chunk 2", "commit 1"]);
  expect(await send()).toEqual({ kind: "saved", hash: `h${SIZE}` });
  expect(state.file?.size).toBe(SIZE);
  expect(calls.join(" ")).toBe("begin begin chunk chunk chunk chunk commit commit");
});

test("a server replaced in the middle knows no upload any more: it begins anew by itself", async () => {
  const { state, send } = server([], "chunk 2");
  expect((await send()).kind).toBe("saved");
  expect(state.file?.size).toBe(SIZE);
});

test("a server replaced right after the file was put in its place: it is there, not a conflict", async () => {
  const { calls, send } = server([], "commit 1");
  expect(await send()).toEqual({ kind: "saved", hash: `h${SIZE}` });
  expect(calls.filter((call) => call === "begin")).toHaveLength(1);
});

test("a file that appeared there meanwhile is a conflict still", async () => {
  const { state, send } = server();
  state.file = { size: 1, hash: "other" };
  expect(await send()).toEqual({ kind: "conflict" });
});

test("a file read piece by piece joins to the base64 of the whole", async () => {
  const data = Uint8Array.from({ length: 1_300_001 }, (_, at) => (at * 31) % 256);
  const port = {
    read: async ({ offset, length }: { offset: number; length: number }) => ({
      bytes: Buffer.from(data.subarray(offset, offset + length)).toString("base64"),
      size: data.length,
      modifiedMs: 1,
    }),
  };
  const client = { port: () => port } as unknown as AppClient;
  const path = "a.bin" as WorkspaceRelativePath;
  const file = await readFile(client, "/work" as FolderPath, path);
  expect(file.pieces.length).toBeGreaterThan(2);
  expect(file).toMatchObject({ read: data.length, size: data.length });
  expect(file.pieces.join("")).toBe(Buffer.from(data).toString("base64"));
  expect(await readFile(client, "/work" as FolderPath, path, 1_000)).toMatchObject({ read: 1_000 });
});
