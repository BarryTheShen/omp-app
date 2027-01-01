import type { AppClient } from "@omp-app/client";
import type { FolderPath, PictureSize, WorkspaceRelativePath } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { askSize, sizeTold } from "./pictureSizes";

const at = (path: string) => path as WorkspaceRelativePath;
const WORK = "/work" as FolderPath;
const NOTES = "/notes" as FolderPath;
const LOOK = { width: 1050, height: 2105 };

/** A server with these pictures; `calls` says what it was asked. */
function server(pictures: Record<string, PictureSize>, can = true) {
  const calls: string[] = [];
  const state = { down: false };
  const port = {
    pictureSizes: async ({ folder, paths }: { folder: string; paths: readonly string[] }) => {
      calls.push(`${folder}: ${paths.length > 4 ? paths.length : paths.join(" ")}`);
      if (state.down) throw new Error("The connection was lost.");
      return { sizes: paths.map((path) => pictures[path] ?? null) };
    },
  };
  const client = { port: () => port, hasCapability: () => can } as unknown as AppClient;
  return { calls, client, state };
}

test("the pictures drawn together are asked about in one call for each folder, and each once", async () => {
  const { calls, client } = server({ "a.png": LOOK, "b.png": { width: 30, height: 20 } });
  const asked = await Promise.all([
    askSize(client, WORK, at("a.png")),
    askSize(client, WORK, at("gone.png")),
    askSize(client, NOTES, at("a.png")),
    askSize(client, WORK, at("b.png")),
    askSize(client, WORK, at("a.png")),
  ]);
  expect(asked).toEqual([LOOK, null, LOOK, { width: 30, height: 20 }, LOOK]);
  expect(calls).toEqual(["/work: a.png gone.png b.png", "/notes: a.png"]);
  expect(sizeTold(client, WORK, at("a.png"))).toEqual(LOOK);
  await expect(askSize(client, WORK, at("a.png"))).resolves.toEqual(LOOK);
  expect(calls).toHaveLength(2);
});

test("more than one call holds go in two", async () => {
  const { calls, client } = server({ "120.png": LOOK });
  const asked = await Promise.all(
    Array.from({ length: 121 }, (_, number) => askSize(client, WORK, at(`${number}.png`))),
  );
  expect(calls).toEqual(["/work: 100", "/work: 21"]);
  expect(asked[120]).toEqual(LOOK);
});

test("one that could not be asked about has no size, and is asked about again as it is drawn again", async () => {
  const { calls, client, state } = server({ "a.png": LOOK });
  state.down = true;
  await expect(askSize(client, WORK, at("a.png"))).resolves.toBeNull();
  state.down = false;
  await expect(askSize(client, WORK, at("a.png"))).resolves.toEqual(LOOK);
  expect(calls).toHaveLength(2);
});

test("a server that does not know the call is not asked", async () => {
  const { calls, client } = server({ "a.png": LOOK }, false);
  await expect(askSize(client, WORK, at("a.png"))).resolves.toBeNull();
  expect(calls).toEqual([]);
});
