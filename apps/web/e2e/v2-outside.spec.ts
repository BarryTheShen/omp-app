import { realTest } from "./real-omp";
import { defineOutsideChecks, OUTSIDE_ENTRIES } from "./v2-outside-checks";

realTest.use({ seedEntries: OUTSIDE_ENTRIES });
defineOutsideChecks("chromium");
