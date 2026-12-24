import { test } from "bun:test";
import { going } from "./places";
import { MORE_FILES, threads } from "./screens";

/**
 * Where this app has each word, icon and box of these screens, for `compare.ts` to hold against the web app's
 * (`../web/places.spec.ts`). It checks nothing itself.
 */
test("the places of threads", async () => {
  const world = await going(MORE_FILES);
  try {
    await threads(world.hand);
  } finally {
    await world.close();
  }
}, 1_500_000);
