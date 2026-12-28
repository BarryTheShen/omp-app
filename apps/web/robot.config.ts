import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * A robot that uses the app in the browser by itself (`robot/robot.spec.ts`), for `ROBOT_MINUTES` in `ROBOT_BROWSER`
 * (chromium, firefox or webkit), with `ROBOT_SEED`'s choices. What it did and found is in `test-results/robot-*`.
 */
export default defineConfig({
  ...base,
  testDir: "./robot",
  // Of its own, as Playwright empties it at the start: robots run beside one another.
  outputDir: `./test-results/run-${process.env.ROBOT_BROWSER ?? "chromium"}-${process.env.ROBOT_SEED ?? 1}`,
  retries: 0,
  use: { ...base.use, trace: "off", actionTimeout: 5_000 },
});
