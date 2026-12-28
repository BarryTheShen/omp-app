import { test } from "bun:test";
import { going } from "./places";
import { FILES, lists } from "./screens";

/**
 * Where this app has each word, icon and box of these screens, for `compare.ts` to hold against the web app's
 * (`../web/places.spec.ts`). It checks nothing itself.
 */
test("the places of lists", async () => {
  const world = await going(FILES);
  try {
    await lists(world.hand);
  } finally {
    await world.close();
  }
}, 1_500_000);
