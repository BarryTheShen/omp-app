import { expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { uploadsOf } from "../src/uploads";

test("an upload and its failure are there for a Files page opened after the one it began in was left", async () => {
  const client = {} as AppClient;
  const folder = "/work/app" as FolderPath;
  const path = "notes/plan.pdf" as WorkspaceRelativePath;
  const began = uploadsOf(client, folder);
  const { promise, reject } = Promise.withResolvers<void>();
  let told = 0;
  const leave = began.subscribe(() => {
    told += 1;
  });
  const sending = began.during({ path, name: "plan.pdf", size: 10 }, (onSent) => {
    onSent(4);
    return promise;
  });
  expect(told).toBe(2);
  leave();

  const later = uploadsOf(client, folder);
  expect(later.now().files).toEqual([{ path, name: "plan.pdf", size: 10, sent: 4 }]);
  expect(uploadsOf(client, "/work/other" as FolderPath).now().files).toEqual([]);
  reject(new Error("No room."));
  await sending.catch((failure: Error) =>
    began.say(`Could not upload plan.pdf. ${failure.message}`),
  );
  expect(later.now()).toEqual({ files: [], failure: "Could not upload plan.pdf. No room." });
  later.say(null);
  expect(later.now().failure).toBeNull();
});
