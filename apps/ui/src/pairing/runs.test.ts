import type { DeviceRuns } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { expect, test } from "vitest";
import { runsWords } from "./runs";

const runs = (part: Partial<DeviceRuns>): DeviceRuns => ({
  deviceId: "one",
  runs: "0.3.2503",
  at: 0,
  newer: null,
  ...part,
});
const at = (day: number, hour: number): number => new Date(2026, 11, day, hour, 30).getTime();

test("a device's line says what it runs, and what is out and brings it when that is newer", () => {
  expect(runsWords(runs({}))).toBe(`${brand.name} 0.3.2503, the latest version`);
  expect(runsWords(runs({ runs: "0.0.0" }))).toBe(`${brand.name} dev, the latest version`);
  expect(runsWords(runs({ runs: "0.3.2465", newer: { edition: "0.3.2503", by: "reload" } }))).toBe(
    `${brand.name} 0.3.2465. 0.3.2503 is available. Reload the page to update`,
  );
  expect(runsWords(runs({ runs: null, newer: { edition: "0.3.2503", by: "reload" } }))).toBe(
    `An earlier ${brand.name}. 0.3.2503 is available. Reload the page to update`,
  );
  expect(runsWords(runs({ runs: at(23, 17) }))).toBe(
    "Update of Dec 23, 5:30 PM, the latest version",
  );
  expect(runsWords(runs({ runs: at(23, 17), newer: { edition: at(24, 12), by: "reopen" } }))).toBe(
    "Update of Dec 23, 5:30 PM. The version of Dec 24, 12:30 PM is available. Close and open the app to update",
  );
});
