import { realTest } from "./real-omp";
import { defineStillTextChecks } from "./v2-still-text-checks";

/** The line that is read, while what stands over it changes its height, in Chromium (the config's Chrome). */
realTest.use({ serviceWorkers: "block" });
defineStillTextChecks("Chromium");
