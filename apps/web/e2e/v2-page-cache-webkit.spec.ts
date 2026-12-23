import { realTest } from "./real-omp";
import { definePageCacheChecks } from "./v2-page-cache-checks";

// WebKit is the engine of the desktop app's window and of the iPhone's browser.
realTest.use({ browserName: "webkit", channel: "" });
definePageCacheChecks("webkit");
