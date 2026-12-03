import type { AppUpdates } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { serverUpdate, updatePopupState } from "./appUpdates";

const updates = (installed: string, latest: string | null): AppUpdates => ({
  installed,
  latest: latest === null ? null : { version: latest, at: "2026-11-20T20:00:00Z" },
  checkedAt: "2026-11-20T21:00:00Z",
  install: { possible: true },
  job: null,
  last: null,
});

test("a newer release is offered by number, never to a development build, and not before a look succeeded", () => {
  expect(serverUpdate(updates("0.3.1684", "0.3.1700"))).toBe("0.3.1700");
  // By number, not by text: 0.3.999 is older than 0.3.1684.
  expect(serverUpdate(updates("0.3.1684", "0.3.999"))).toBeNull();
  expect(serverUpdate(updates("0.3.1684", "0.3.1684"))).toBeNull();
  expect(serverUpdate(updates("0.3.1684", "0.4.0"))).toBe("0.4.0");
  expect(serverUpdate(updates("0.0.0", "0.3.1700"))).toBeNull();
  expect(serverUpdate(updates("dev", "0.3.1700"))).toBeNull();
  expect(serverUpdate(updates("0.3.1684", null))).toBeNull();
  expect(serverUpdate(null)).toBeNull();
});

const none = new Set<string>();

test("the popup offers a newer release until Later, and says why when this server cannot install it", () => {
  expect(updatePopupState(updates("0.3.1684", "0.3.1700"), null, none)).toEqual({
    kind: "offer",
    version: "0.3.1700",
    reason: null,
  });
  expect(updatePopupState(updates("0.3.1684", "0.3.1700"), null, new Set(["0.3.1700"]))).toEqual({
    kind: "none",
  });
  const refused: AppUpdates = {
    ...updates("0.3.1684", "0.3.1700"),
    install: { possible: false, reason: "No sudo." },
  };
  expect(updatePopupState(refused, null, none)).toEqual({
    kind: "offer",
    version: "0.3.1700",
    reason: "No sudo.",
  });
  expect(updatePopupState(updates("0.3.1700", "0.3.1700"), null, none)).toEqual({ kind: "none" });
  expect(updatePopupState(null, null, none)).toEqual({ kind: "none" });
});

test("an update under way shows its download's share, then the install; a failed one shows until put away", () => {
  const started = updates("0.3.1684", "0.3.1700");
  const downloading = (received: number, total: number | null) => ({
    version: "0.3.1700",
    step: "downloading" as const,
    received,
    total,
  });
  // Even after Later: the update the person started shows its progress.
  expect(updatePopupState(started, downloading(25, 100), new Set(["0.3.1700"]))).toEqual({
    kind: "downloading",
    version: "0.3.1700",
    fraction: 0.25,
  });
  expect(updatePopupState(started, downloading(25, null), none)).toMatchObject({ fraction: null });
  // A server without the progress method: the job from appUpdates, with no share.
  const job = { ...started, job: { version: "0.3.1700", step: "downloading" as const, at: "x" } };
  expect(updatePopupState(job, null, none)).toEqual({
    kind: "downloading",
    version: "0.3.1700",
    fraction: null,
  });
  expect(updatePopupState(started, { ...downloading(100, 100), step: "installing" }, none)).toEqual(
    { kind: "installing", version: "0.3.1700" },
  );
  const failed = {
    ...started,
    job: { version: "0.3.1700", step: "failed" as const, at: "x", detail: "apt said no" },
  };
  expect(updatePopupState(failed, { ...downloading(5, 100), step: "failed" }, none)).toEqual({
    kind: "failed",
    version: "0.3.1700",
    detail: "apt said no",
  });
  expect(updatePopupState(failed, null, new Set(["0.3.1700"]))).toEqual({ kind: "none" });
});
