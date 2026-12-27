/**
 * The omp release the app runs and supports: the `@oh-my-pi/pi-coding-agent` version `packages/server/package.json` pins,
 * whose command line the app builds into its chat host and runs, and no other. The contracts package cannot read that file,
 * so `packages/server/src/omp-host/omp-version.test.ts` keeps the two equal.
 */
export const OMP_FLOOR_VERSION = "19.8.14";

/** How the server says that omp did not start, in every place that does. */
export const OMP_DID_NOT_START = "omp could not start";
