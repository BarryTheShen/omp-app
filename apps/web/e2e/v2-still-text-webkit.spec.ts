import { realTest } from "./real-omp";
import { defineStillTextChecks } from "./v2-still-text-checks";

/** The line that is read, while what stands over it changes its height, in WebKit (Safari's and the old desktop's engine). */
realTest.use({ browserName: "webkit", channel: "", serviceWorkers: "block" });
defineStillTextChecks("WebKit");
