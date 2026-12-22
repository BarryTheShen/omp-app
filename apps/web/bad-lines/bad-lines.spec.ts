import { LINES, type LineName } from "../../../packages/server/test/bad-line/bad-line";
import { expect, realTest } from "../e2e/real-omp";
import { type App, chatRow, FILES, LONG_TURN, messageBox, overLine, type Took, timed } from "./app";
import { OPENED, SENT } from "./features";
import { LIMITS } from "./limits";
import type { Row } from "./table";

/**
 * Every feature of the app on bad lines, beside a chat that pours out text. The owner: "basically worst case scenario to
 * test out ALL the features" (Dec 22), after a day on which each of them had been slow for him in turn. For each: it
 * shows at once that it took the click, its content comes in time, it is there at once every other time (also after the
 * page was loaded again, and on a line that is dead), and what is sent arrives exactly once.
 */
realTest.use({
  seedSessions: 30,
  seedLongTurn: LONG_TURN,
  seedWorkspace: { files: FILES, gitRepo: true },
});

/** Waits this many times the limit before it gives up, so a number over the limit is a number. */
const PATIENCE = 4;

/** What one test measured. A number over its limit fails the test once everything in it is measured. */
class Measured {
  readonly rows: Row[] = [];
  readonly #app: App;

  constructor(app: App) {
    this.#app = app;
  }

  add(feature: string, step: string, took: Took, limit: number): void {
    const { reacts } = LIMITS[this.#app.name];
    const over: string[] = [];
    if (took.reacts === null || took.reacts > reacts) over.push("reacts");
    if (took.content === null || took.content > limit) over.push("content");
    const heard = this.#app.heard();
    this.rows.push({
      line: this.#app.name,
      feature,
      step,
      ...took,
      limit,
      over,
      ...(over.length > 0 ? { heard } : {}),
    });
  }

  failed(feature: string, step: string, limit: number, error: unknown): void {
    const problem = String(error).split("\n")[0] ?? "";
    this.rows.push({
      line: this.#app.name,
      feature,
      step,
      reacts: null,
      content: null,
      kilobytes: 0,
      limit,
      over: ["content"],
      problem,
    });
  }

  get over(): string[] {
    return this.rows
      .filter((row) => row.over.length > 0)
      .map((row) => {
        const ms = (value: number | null) => (value === null ? "never" : `${value} ms`);
        return `${row.feature}, ${row.step}: reacts ${ms(row.reacts)}, there ${ms(row.content)} (at most ${row.limit} ms)${row.problem === undefined ? "" : ` ${row.problem}`}`;
      });
  }
}

/** The page is up: its chats are listed, and the shown one can be written in. */
const up = async ({ page }: App): Promise<boolean> =>
  (await chatRow(page, "hello").isVisible()) &&
  (await messageBox(page).last().isVisible()) &&
  (await messageBox(page).last().getAttribute("placeholder")) === "Message omp";

for (const name of Object.keys(LINES) as LineName[]) {
  for (const [group, features] of Object.entries(OPENED)) {
    realTest(`${name} line: ${group}`, async ({ realApp }, testInfo) => {
      const app = await overLine(realApp, name);
      const limits = LIMITS[name];
      const measured = new Measured(app);
      const pass = async (step: string, limit: number, patience = PATIENCE): Promise<void> => {
        for (const feature of features) {
          try {
            await feature.before?.(app);
            app.heard();
            const took = await timed(
              app.line,
              () => feature.act(app),
              () => feature.reacts(app),
              () => feature.done(app),
              Math.max(limit * patience, 5_000),
            );
            measured.add(feature.name, step, took, limit);
            if (took.content === null)
              await testInfo.attach(`${feature.name}, ${step}`, {
                body: await app.page.screenshot(),
                contentType: "image/png",
              });
            await feature.back(app);
          } catch (error) {
            measured.failed(feature.name, step, limit, error);
            await app.page.keyboard.press("Escape").catch(() => undefined);
          }
        }
      };
      try {
        await pass("first time", limits.first);
        await pass("again", limits.again);
        const start = await timed(
          app.line,
          async () => void (await app.page.reload({ waitUntil: "commit" })),
          async () => true,
          () => up(app),
          limits.start * PATIENCE,
        );
        measured.add(`The page (${group})`, "reload", start, limits.start);
        await pass("after a reload", limits.afterReload);
        app.line.die();
        await pass("on a dead line", limits.again, 1);
        app.line.recover();
      } finally {
        await testInfo.attach("rows", {
          body: JSON.stringify(measured.rows),
          contentType: "application/json",
        });
        await app.line.close();
      }
      expect(measured.over).toEqual([]);
    });
  }

  realTest(`${name} line: what is sent`, async ({ realApp }, testInfo) => {
    const app = await overLine(realApp, name);
    const limits = LIMITS[name];
    const measured = new Measured(app);
    const send = async (step: string, limit: number, dead: boolean): Promise<void> => {
      for (const [index, sent] of SENT.entries()) {
        const text = `${step.replaceAll(" ", "-")}-${index}`;
        try {
          if (dead) app.line.die();
          const back = dead ? setTimeout(() => app.line.recover(), 8_000) : undefined;
          const took = await timed(
            app.line,
            () => sent.act(app, text),
            () => sent.reacts(app, text),
            () => sent.done(app, text),
            limit * PATIENCE,
          );
          clearTimeout(back);
          app.line.recover();
          measured.add(sent.name, step, took, limit);
          const times = await sent.arrived(app, text);
          if (times !== 1)
            measured.failed(sent.name, `${step}, arrived`, 1, `arrived ${times} times, not once`);
        } catch (error) {
          app.line.recover();
          measured.failed(sent.name, step, limit, error);
        }
      }
    };
    try {
      await send("sent", limits.sent, false);
      // Sent while nothing gets through: it shows at once, goes out by itself once the line is back, and only once.
      await send("sent on a dead line", limits.sent + 8_000 + 15_000, true);
    } finally {
      await testInfo.attach("rows", {
        body: JSON.stringify(measured.rows),
        contentType: "application/json",
      });
      await app.line.close();
    }
    expect(measured.over).toEqual([]);
  });
}
