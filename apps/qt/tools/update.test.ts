import { expect, test } from "bun:test";
import type { AppUpdateProgress, AppUpdates } from "@omp-app/contracts";
import { serverUpdate, updatePopupState } from "../../ui/src/settings/appUpdates";
import * as qt from "../qml/update.mjs";

const at = "2026-12-03T20:00:00.000Z";
const installs = [{ possible: true } as const, { possible: false, reason: "Not the omp-app service." } as const];
const jobs: AppUpdates["job"][] = [
  null,
  { version: "0.3.1700", step: "downloading", at },
  { version: "0.3.1700", step: "installing", at },
  { version: "0.3.1700", step: "failed", at, detail: "apt refused" },
  { version: "0.3.1690", step: "failed", at },
];
const progresses: (AppUpdateProgress | null)[] = [
  null,
  { version: "0.3.1700", step: "downloading", received: 25, total: 100 },
  { version: "0.3.1700", step: "downloading", received: 25, total: null },
  { version: "0.3.1700", step: "downloading", received: 300, total: 100 },
  { version: "0.3.1700", step: "installing", received: 100, total: 100 },
  { version: "0.3.1700", step: "failed", received: 5, total: 100 },
];

/** Every mix of what the server answers: the card's state matches the web's for each. */
test("the card shows what the web's update popup shows, for every server answer, download and Later", () => {
  let cases = 0;
  for (const installed of ["0.3.1684", "0.3.1700", "0.0.0", "dev"])
    for (const latest of [null, { version: "0.3.1700", at }])
      for (const install of installs)
        for (const job of jobs)
          for (const progress of progresses)
            for (const dismissed of [[], ["0.3.1700"], ["0.3.1690"]]) {
              const updates = { installed, latest, checkedAt: at, install, job, last: null } as AppUpdates;
              for (const answer of [updates, null]) {
                expect(qt.popupState(answer, progress, dismissed)).toEqual(
                  updatePopupState(answer, progress, new Set(dismissed)),
                );
                expect(qt.serverUpdate(answer)).toEqual(serverUpdate(answer));
                cases += 1;
              }
            }
  expect(cases).toBeGreaterThan(1000);
});

test("the desktop app's own download reads as a share once its size is known", () => {
  expect(qt.fractionOf({ received: 50, total: 200 })).toBe(0.25);
  expect(qt.fractionOf({ received: 500, total: 200 })).toBe(1);
  expect(qt.fractionOf({ received: 50, total: null })).toBeNull();
  expect(qt.fractionOf(null)).toBeNull();
  expect(qt.parsed("")).toBeNull();
  expect(qt.parsed("{")).toBeNull();
  expect(qt.parsed('{"received":1,"total":null}')).toEqual({ received: 1, total: null });
});
