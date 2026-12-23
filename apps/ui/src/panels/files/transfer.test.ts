import { AppFailure, type FolderPath, type WorkspaceRelativePath } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { uploadBytes } from "./transfer";

const FOLDER = "/work" as FolderPath;
const PATH = "big.bin" as WorkspaceRelativePath;
const BYTES = new Uint8Array(3 * 1024 * 1024);

const gone = () =>
  new AppFailure({ code: "not_found", message: "This upload is gone", retryable: false });

/** A server that is replaced once `forgetsAt` says so: it knows none of the uploads begun before. */
function server(forgetsAt: "chunk" | "commit" | "after-commit") {
  let known = new Map<string, number>();
  let replaced = false;
  let begun = 0;
  const written = new Map<string, number>();
  const replaceAt = (step: string): void => {
    if (replaced || step !== forgetsAt) return;
    replaced = true;
    known = new Map();
  };
  const take = (uploadId: string): number => {
    const size = known.get(uploadId);
    if (size === undefined) throw gone();
    return size;
  };
  const files = {
    beginWrite: async ({ expectedHash }: { expectedHash?: string | null }) => {
      if (expectedHash === null && written.has(PATH))
        throw new AppFailure({ code: "conflict", message: "It is there", retryable: false });
      begun += 1;
      known.set(`u${begun}`, 0);
      return { uploadId: `u${begun}` };
    },
    writeChunk: async ({ uploadId, bytes }: { uploadId: string; bytes: string }) => {
      if (take(uploadId) > 0) replaceAt("chunk");
      known.set(uploadId, take(uploadId) + atob(bytes).length);
      return {};
    },
    commit: async ({ uploadId }: { uploadId: string }) => {
      replaceAt("commit");
      written.set(PATH, take(uploadId));
      // Written, and its answer lost with the server: the next one is asked and knows nothing of it.
      replaceAt("after-commit");
      take(uploadId);
      return { hash: "h" };
    },
    stat: async () => ({ size: written.get(PATH), hash: "h" }),
  };
  return { files: files as never, written, begun: () => begun };
}

describe("an upload whose server is replaced on the way", () => {
  test.each([
    ["chunk", 2],
    ["commit", 2],
    ["after-commit", 1],
  ] as const)("forgotten at %s, it is written whole", async (forgetsAt, begins) => {
    const { files, written, begun } = server(forgetsAt);
    // Before its commit nothing was written: there is no file to take for it.
    const hash = await uploadBytes(files, FOLDER, PATH, BYTES, { expectedHash: null });
    expect(hash).toBe("h");
    expect(written.get(PATH)).toBe(BYTES.length);
    expect(begun()).toBe(begins);
  });
});
