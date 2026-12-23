import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { faults } from "./audit";
import { keep, STILL_MS } from "./desktop";
import { type Feature, OPENED, SENT } from "./features";
import { close, LINES, type LineName, type OverLine, overLine } from "./line";
import { until } from "./server";

/**
 * Every feature on bad lines, beside a chat that pours out text, as the web suite does it (`apps/web/bad-lines`): it shows
 * at once that it took the click, its content comes in time, it is there at once every other time (also after the app was
 * started again), and what is sent arrives exactly once. Meanwhile the window never stands still.
 */
const AT_ONCE = { reacts: 600, again: 600, restarted: 800, start: 2_000 };
const LIMITS = {
  none: { ...AT_ONCE, first: 1_500, sent: 2_000 },
  good: { ...AT_ONCE, first: 2_000, sent: 3_000 },
  weak: { ...AT_ONCE, first: 3_000, sent: 5_000 },
  evening: { ...AT_ONCE, first: 8_000, sent: 12_000 },
  "drops out": { ...AT_ONCE, first: 20_000, sent: 25_000 },
} as const satisfies Record<LineName | "none", object>;
/** The window may stand still this long at most. */
const STILL = Number(process.env.OMP_TEST_STILL_MS ?? STILL_MS);
/** Only the lines and the features these match, while one is worked on. */
const LINE = process.env.OMP_TEST_LINE ?? "evening";
const ONLY = new RegExp(process.env.OMP_TEST_ONLY ?? "");
const PATIENCE = 4;

interface Took {
  readonly reacts: number | null;
  readonly there: number | null;
  readonly still: number;
}

/** Does something and times it, from the press to its content, for at most `most` ms. */
async function timed(
  world: OverLine,
  act: () => Promise<void>,
  reacts: () => Promise<boolean>,
  done: () => Promise<boolean>,
  most: number,
): Promise<Took> {
  await world.app.settle(1_500);
  await world.app.stood();
  world.app.waitedFor = "";
  const started = Date.now();
  await act();
  let reacted: number | null = null;
  for (;;) {
    if (reacted === null && (await reacts())) reacted = Date.now() - started;
    if (reacted !== null && (await done()))
      return { reacts: reacted, there: Date.now() - started, still: await world.app.stood() };
    if (Date.now() - started > most)
      return { reacts: reacted, there: null, still: await world.app.stood() };
    await Bun.sleep(15);
  }
}

for (const name of (["none", ...Object.keys(LINES)] as (LineName | "none")[]).filter((one) =>
  LINE.split(",").includes(one),
)) {
  const limits = LIMITS[name];
  describe(`${name} line`, () => {
    let world: OverLine | undefined;
    beforeAll(async () => {
      world = await overLine(name);
      world.app.atOnce = true;
    }, 180_000);
    afterAll(async () => {
      if (world !== undefined) await close(world);
    }, 60_000);
    const up = (): OverLine => {
      if (world === undefined) throw new Error("the app did not open");
      return world;
    };
    const judge = async (
      feature: string,
      step: string,
      took: Took,
      limit: number,
    ): Promise<string[]> => {
      const ms = (value: number | null) => (value === null ? "never" : `${value} ms`);
      const over = [
        ...(took.reacts === null || took.reacts > limits.reacts
          ? [`${step}: reacts ${ms(took.reacts)}`]
          : []),
        ...(took.there === null || took.there > limit
          ? [`${step}: there ${ms(took.there)} (at most ${limit})`]
          : []),
        ...(took.still > STILL ? [`${step}: the window stood still ${took.still} ms`] : []),
      ];
      console.log(
        `${name} | ${feature} | ${step} | reacts ${took.reacts} | there ${took.there} | still ${took.still}${over.length > 0 ? ` | OVER ${up().app.waitedFor}` : ""}`,
      );
      if (over.length > 0) await keep(up().app, `${name}, ${feature}, ${step}`);
      return over;
    };

    /** Opens it, times it against `limit`, looks at how it is laid out, and puts it away: what was wrong. */
    const once = async (feature: Feature, step: string, limit: number): Promise<string[]> => {
      const { app } = up();
      try {
        await feature.before?.(up());
        const took = await timed(
          up(),
          () => feature.act(up()),
          () => feature.reacts(up()),
          () => feature.done(up()),
          Math.max(limit * PATIENCE, 5_000),
        );
        const over = await judge(feature.name, step, took, limit);
        const laid = faults(await app.settle(2_000), app.size).map((one) => `${step}: ${one}`);
        if (laid.length > 0) await keep(app, `${name}, ${feature.name}, layout`);
        await feature.back(up());
        return [...over, ...laid];
      } catch (failure) {
        await keep(app, `${name}, ${feature.name}, ${step}`);
        // One that crashed is this feature's failure; the next ones have it again.
        if (app.ended === undefined) app.key("Escape");
        else await app.start();
        return [`${step}: ${String(failure).split("\n")[0]}`];
      }
    };

    for (const [group, all] of Object.entries(OPENED)) {
      const features = all.filter((one) => ONLY.test(one.name));
      for (const feature of features)
        test(`${group}: ${feature.name}`, async () => {
          expect([
            ...(await once(feature, "first time", limits.first)),
            ...(await once(feature, "again", limits.again)),
          ]).toEqual([]);
        }, 180_000);
      if (features.length > 0)
        test(`${group}: at once after a restart too`, async () => {
          const { app } = up();
          await app.quit();
          await app.start({ settled: false });
          await app.one({ kind: "Rich", text: "hello" }, 60_000);
          const started = Date.now() - app.began;
          console.log(`${name} | start | ${started}`);
          const over: string[] = started > limits.start ? [`started in ${started} ms`] : [];
          for (const feature of features)
            over.push(
              ...(await once(feature, "after a restart", limits.restarted)).map(
                (one) => `${feature.name}, ${one}`,
              ),
            );
          expect(over).toEqual([]);
        }, 600_000);
    }

    for (const [at, sent] of SENT.entries())
      if (ONLY.test(sent.name))
        test(`sending: ${sent.name}`, async () => {
          const text = `words ${at} of the ${name.replace(" ", "-")} line`;
          const over: string[] = [];
          try {
            await sent.before?.(up(), text);
            const took = await timed(
              up(),
              () => sent.act(up(), text),
              () => sent.reacts(up(), text),
              () => sent.done(up(), text),
              limits.sent * PATIENCE,
            );
            over.push(...(await judge(sent.name, "sent", took, limits.sent)));
            // omp writes its file a moment after it answers; a second copy would come soon after the first.
            await until(
              "it in omp's file",
              async () => (await sent.arrived(up(), text)) > 0,
              15_000,
            ).catch(() => undefined);
            await Bun.sleep(1_500);
            const times = await sent.arrived(up(), text);
            if (times !== 1) over.push(`arrived ${times} times`);
          } catch (failure) {
            await keep(up().app, `${name}, ${sent.name}`);
            if (up().app.ended === undefined) up().app.key("Escape");
            else await up().app.start();
            over.push(String(failure).split("\n")[0] ?? "");
          } finally {
            await sent.after?.(up()).catch(async (failure) => {
              await keep(up().app, `${name}, ${sent.name}, after`);
              over.push(`after: ${String(failure).split("\n")[0]}`);
            });
          }
          expect(over).toEqual([]);
        }, 240_000);
  });
}
