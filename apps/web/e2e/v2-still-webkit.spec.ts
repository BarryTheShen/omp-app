import { realTest } from "./real-omp";
import { defineStillChecks } from "./v2-still-checks";

/** The same in WebKit, the old desktop window's engine. */
realTest.use({ browserName: "webkit", channel: "" });
defineStillChecks("webkit");
