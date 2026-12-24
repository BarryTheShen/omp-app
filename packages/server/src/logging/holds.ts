import * as jsc from "bun:jsc";
import type { Logger } from "./logger";

/**
 * What held the server: each time its one thread gave nobody a turn for `HELD_MS`, a `held` line says for how long and in
 * which functions it was. JavaScriptCore's own sampler looks every millisecond while this is on, which `kill -USR2` turns
 * on for half an hour (and off again); else it costs nothing. Few samples for a long hold mean that no code of ours ran:
 * the collector, or a wait for the disk.
 */
export interface HoldWatch {
  toggle(): void;
}

const TURN_MS = 50;
const HELD_MS = 150;
/** The samples of quiet times are let go this often. */
const LET_GO_MS = 5_000;
const ON_FOR_MS = 30 * 60_000;

type Samples = jsc.SamplingProfileStackTraces;
/** What the sampler noted since the last call (Bun's types leave it out). */
const { samplingProfilerStackTraces } = jsc as typeof jsc & {
  samplingProfilerStackTraces(): Samples;
};

/** Where the samples were, the most frequent first: the four innermost functions of each and the one that began it. */
export function heldIn(traces: Samples["traces"]): string {
  const places = new Map<string, number>();
  for (const { frames } of traces) {
    const names = frames.map(({ name }) => (name === "" ? "?" : name));
    const began =
      names.length > 5 ? ` … ${names.at(-1)}` : names[4] === undefined ? "" : ` < ${names[4]}`;
    const place = `${names.slice(0, 4).join(" < ")}${began}`;
    places.set(place, (places.get(place) ?? 0) + 1);
  }
  return [...places]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([place, times]) => `${place} ${Math.round((100 * times) / traces.length)}%`)
    .join("; ");
}

export function createHoldWatch(logger: Logger): HoldWatch {
  let off: (() => void) | undefined;
  const on = (): void => {
    const over = Promise.withResolvers<void>();
    // The sampler ends with what it samples: this runs until the watch is over.
    void jsc.profile(() => over.promise, 1_000);
    let last = performance.now();
    let letGo = last;
    const turn = setInterval(() => {
      const now = performance.now();
      const held = now - last - TURN_MS;
      last = now;
      if (held < HELD_MS && now - letGo < LET_GO_MS) return;
      letGo = now;
      const { traces } = samplingProfilerStackTraces();
      if (held < HELD_MS) return;
      const since = (traces.at(-1)?.timestamp ?? 0) - held / 1_000;
      const during = traces.filter(({ timestamp }) => timestamp >= since);
      logger.info("held", { ms: Math.round(held), samples: during.length, in: heldIn(during) });
      last = performance.now();
    }, TURN_MS);
    const end = setTimeout(() => off?.(), ON_FOR_MS);
    turn.unref();
    end.unref();
    off = () => {
      clearInterval(turn);
      clearTimeout(end);
      over.resolve();
      off = undefined;
      logger.info("holds.off");
    };
    logger.info("holds.on", { minutes: ON_FOR_MS / 60_000 });
  };
  return { toggle: () => (off === undefined ? on() : off()) };
}
