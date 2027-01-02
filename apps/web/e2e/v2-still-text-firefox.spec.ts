import { existsSync } from "node:fs";
import { firefox } from "@playwright/test";
import { realTest } from "./real-omp";
import { defineStillTextChecks } from "./v2-still-text-checks";

/** The line that is read, while what stands over it changes its height, in Firefox, as Playwright's own build runs it. */
realTest.use({ browserName: "firefox", channel: "", serviceWorkers: "block" });
realTest.skip(
  !existsSync(firefox.executablePath()),
  "Playwright's Firefox is not installed here (PLAYWRIGHT_BROWSERS_PATH)",
);
defineStillTextChecks("Firefox");
