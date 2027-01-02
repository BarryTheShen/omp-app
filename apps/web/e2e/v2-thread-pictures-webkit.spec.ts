import { realTest } from "./real-omp";
import { defineThreadPictureChecks } from "./v2-thread-pictures-checks";

/**
 * A thread's pictures coming while one reads, in WebKit, the desktop window's engine. Without the app's service worker:
 * what passes by it there cannot be held back.
 */
realTest.use({ browserName: "webkit", channel: "", serviceWorkers: "block" });
defineThreadPictureChecks("webkit");
