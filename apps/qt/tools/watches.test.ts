import { expect, test } from "bun:test";
import { WATCH_BAD_TOLD, type Watch } from "../../../packages/contracts/src/ports/A0/watches";
import * as web from "../../ui/src/watches/words";
import * as qt from "../qml/watches.mjs";

// The desktop app's Watches say what the web app's say: `qml/watches.mjs` beside `apps/ui/src/watches/words.ts`.

const NOW = new Date(2026, 11, 26, 14, 30).getTime();
const HOUR = 3_600_000;

test("the words of the section", () => {
  expect(qt.WATCHES).toEqual(web.WATCHES);
  for (const ms of [10_000, 30_000, 90_000, 600_000, 6 * HOUR, 24 * HOUR, 48 * HOUR, 25 * HOUR])
    expect(qt.everyWords(ms)).toBe(web.everyWords(ms));
});

test("a watch's line, whatever it does and however it ended", () => {
  for (const every of [null, 600_000])
    for (const until of [null, NOW + 24 * HOUR])
      for (const bad of [0, WATCH_BAD_TOLD - 1, WATCH_BAD_TOLD, 7])
        for (const running of [true, false])
          for (const startedAt of [null, NOW - 10 * 60_000, NOW - 30 * HOUR])
            for (const next of [null, NOW + 60_000])
              for (const how of [null, "well", "badly", "time"] as const) {
                const watch: Watch = {
                  name: "cert",
                  about: "The new certificate",
                  command: "look",
                  thread: null,
                  until,
                  every,
                  keep: false,
                  running,
                  startedAt,
                  next,
                  bad,
                  over: how === null ? null : { at: NOW - 24 * HOUR, how },
                };
                expect(qt.watchWords(watch, NOW)).toBe(web.watchWords(watch, NOW));
              }
});
