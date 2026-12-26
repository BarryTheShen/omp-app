import { realTest } from "./real-omp";
import { defineOutsideChecks, OUTSIDE_ENTRIES } from "./v2-outside-checks";

// The desktop window's engine, and Safari's.
realTest.use({ browserName: "webkit", channel: "", seedEntries: OUTSIDE_ENTRIES });
defineOutsideChecks("webkit");
