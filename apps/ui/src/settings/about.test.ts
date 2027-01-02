import type { AppUpdates, OmpUpdates } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { describe, expect, test } from "vitest";
import { checksOmp, desktopState, newerThan, ompState, releaseLine, serverState } from "./about";

const updates = (change: Partial<AppUpdates>): AppUpdates =>
  ({
    installed: "0.4.0",
    latest: { version: "0.4.0", at: "2026-12-01T00:00:00.000Z" },
    checkedAt: null,
    install: { possible: true },
    job: null,
    last: null,
    ...change,
  }) as AppUpdates;

const omp = (
  job: Partial<NonNullable<OmpUpdates["job"]>> | null,
  change: Partial<OmpUpdates> = {},
): OmpUpdates =>
  ({
    enabled: true,
    schedule: { everyNights: 3, installHour: 3 },
    request: null,
    job:
      job === null ? null : { lastNight: { at: "2026-12-01T00:00:00.000Z", result: "" }, ...job },
    ...change,
  }) as OmpUpdates;

describe("About and updates", () => {
  test("a program is up to date only once the newest release is known and the look did not fail", () => {
    const newer = { version: "0.4.1", at: "2026-12-02T00:00:00.000Z" };
    expect(serverState(updates({}))).toEqual({ text: "Up to date", newest: true });
    expect(serverState(updates({ latest: newer }))).toEqual({
      text: "0.4.1 is available",
      newest: false,
    });
    expect(serverState(updates({ checkProblem: "GitHub answered 403." })).newest).toBe(false);
    expect(serverState(updates({ latest: null })).text).toBe("");
    expect(desktopState("0.3.9", updates({})).text).toBe("0.4.0 is available");
    // A build from the source has no release to compare.
    expect(newerThan("0.0.0", updates({}))).toBeNull();
    expect(releaseLine("0.0.0")).toBe(`A development build of ${brand.name}`);
  });

  test("omp's row says what stops it first, then what its job does", () => {
    expect(ompState(omp({ blocked: "a check failed", pending: "19.9.2" })).text).toBe(
      "Updates are stopped",
    );
    expect(ompState(omp({ running: "testing" })).text).toBe("Checking…");
    expect(ompState(omp({ pending: "19.9.2" })).text).toBe("19.9.2 is ready");
    expect(ompState(omp({}, { enabled: false })).text).toBe("Automatic updates are off");
    expect(ompState(omp(null)).text).toBe("");
  });

  test("Check for updates never asks for an omp where it does not update by itself", () => {
    expect(checksOmp(omp({}), false)).toBe(true);
    expect(checksOmp(omp({}), true)).toBe(false);
    expect(checksOmp(omp({}, { enabled: false }), false)).toBe(false);
    expect(checksOmp(omp(null), false)).toBe(false);
  });
});
