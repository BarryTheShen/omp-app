// @vitest-environment jsdom

import { setTimeout as sleep } from "node:timers/promises";
import type { AppClient } from "@omp-app/client";
import { AppFailure, type FolderPath, type WorkspaceRelativePath } from "@omp-app/contracts";
import { act } from "react";
import { expect, it } from "vitest";
import { testPage } from "../../testPage";
import { FileDialog } from "./FileDialog";

it("shows the file a link in the one before led to, also when that one's answer comes later", async () => {
  const before = Promise.withResolvers<never>();
  const next = {
    kind: "file",
    size: 1_000_000_000,
    modifiedMs: 1,
    hash: null,
    mediaType: "video/mp4",
  };
  const client = {
    hasCapability: () => false,
    noteEvent: () => undefined,
    port: () => ({
      stat: async ({ path }: { path: string }) => (path === "before.md" ? before.promise : next),
    }),
  } as unknown as AppClient;
  const dialog = (path: string) => (
    <FileDialog
      client={client}
      folder={"/tmp/of-this-test" as FolderPath}
      path={path as WorkspaceRelativePath}
      readOnly
      back="Back"
      onClose={() => undefined}
    />
  );
  const { draw } = await testPage(dialog("before.md"));
  await draw(dialog("next.mp4"));
  await act(() => sleep(50));
  const shown = document.body.textContent;
  expect(shown).toContain("next.mp4");
  await act(async () =>
    before.reject(new AppFailure({ code: "not_found", message: "none", retryable: false })),
  );
  await act(() => sleep(50));
  expect(document.body.textContent).toBe(shown);
  await draw(null);
});
