import { stripVTControlCharacters } from "node:util";
import type { TestInfo } from "@playwright/test";
import { LINES, type LineName } from "../../../packages/server/test/bad-line/bad-line";
import { expect, realTest } from "../e2e/real-omp";
import {
  type App,
  chatRow,
  FILES,
  isLive,
  LONG_TURN,
  messageBox,
  overLine,
  type Took,
  there,
  timed,
} from "./app";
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
  serverEnv: { OMP_APP_DEVICE_ACCESS: "1", OMP_APP_REMOTE_ORIGIN: "https://omp.example.test" },
});

/** Waits this many times the limit before it gives up, so a number over the limit is a number. */
const PATIENCE = Number(process.env.BAD_LINES_PATIENCE ?? 4);
/** Only the features whose name this matches, while one is worked on (`BAD_LINES_ONLY="Stop|Rename"`). */
const ONLY = new RegExp(process.env.BAD_LINES_ONLY ?? "");

/** The page as it stands when something did not come. */
async function picture(app: App, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name.replaceAll(/[^\w]+/g, "-")}.png`);
  await app.page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

const say = ({ line, feature, step, reacts, content, over, problem }: Row): void =>
  console.log(
    `${line} | ${feature} | ${step} | reacts ${reacts} | there ${content}${over.length > 0 ? " | OVER" : ""}${problem === undefined ? "" : ` | ${problem}`}`,
  );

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
    this.#keep({
      line: this.#app.name,
      feature,
      step,
      ...took,
      limit,
      over,
      ...(over.length > 0 ? { heard } : {}),
    });
  }

  #keep(row: Row): void {
    this.rows.push(row);
    say(row);
  }

  failed(feature: string, step: string, limit: number, error: unknown): void {
    // What went wrong, and what a click that never came waited for.
    const [first = "", ...log] = stripVTControlCharacters(String(error)).split("\n");
    const why = log
      .map((line) => line.trim())
      .filter((line) => /intercepts|not (visible|enabled|stable)|outside/.test(line));
    const problem = [first, ...new Set(why)].join(" ").slice(0, 400);
    this.#keep({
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

/** The page is up: its chats are listed, the shown one's messages stand there, and it can be written in. */
const up = async ({ page }: App): Promise<boolean> =>
  (await chatRow(page, "hello").isVisible()) &&
  (await messageBox(page).last().isEditable()) &&
  (await there(page.getByText("pong", { exact: true })));

for (const name of Object.keys(LINES) as LineName[]) {
  for (const [group, features] of Object.entries(OPENED)) {
    realTest(`${name} line: ${group}`, async ({ realApp }, testInfo) => {
      const app = await overLine(realApp, name);
      const limits = LIMITS[name];
      const measured = new Measured(app);
      const pass = async (step: string, limit: number, patience = PATIENCE): Promise<void> => {
        for (const feature of features.filter(({ name }) => ONLY.test(name))) {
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
            if (took.content === null) await picture(app, testInfo, `${feature.name}, ${step}`);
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
        const dead = await timed(
          app.line,
          async () => void (await app.page.reload({ waitUntil: "commit" })),
          async () => true,
          () => up(app),
          limits.start * PATIENCE,
        );
        measured.add(`The page (${group})`, "on a dead line", dead, limits.start);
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

  realTest(`${name} line: the page connects`, async ({ realApp }, testInfo) => {
    const app = await overLine(realApp, name);
    const measured = new Measured(app);
    try {
      for (const step of ["reload", "again"]) {
        const took = await timed(
          app.line,
          async () => void (await app.page.reload({ waitUntil: "commit" })),
          async () => true,
          async () => (await there(messageBox(app.page))) && (await isLive(app.page)),
          LIMITS[name].live * PATIENCE,
        );
        measured.add("The page, connected", step, took, LIMITS[name].live);
      }
    } finally {
      await testInfo.attach("rows", {
        body: JSON.stringify(measured.rows),
        contentType: "application/json",
      });
      await app.line.close();
    }
    expect(measured.over).toEqual([]);
  });

  realTest(`${name} line: what is sent`, async ({ realApp }, testInfo) => {
    const app = await overLine(realApp, name);
    const limits = LIMITS[name];
    const measured = new Measured(app);
    const send = async (step: string, limit: number, dead: boolean): Promise<void> => {
      for (const [index, sent] of SENT.entries()) {
        if (!ONLY.test(sent.name)) continue;
        const text = `${step.replaceAll(" ", "-")}-${index}`;
        try {
          await sent.before?.(app, text);
          app.heard();
          if (dead) app.line.die();
          const back = dead ? setTimeout(() => app.line.recover(), 8_000) : undefined;
          const took = await timed(
            app.line,
            () => sent.act(app, text),
            () => sent.reacts(app, text),
            () => sent.done(app, text),
            limit * PATIENCE,
            () => picture(app, testInfo, `${sent.name}, ${step}, late`),
          );
          clearTimeout(back);
          app.line.recover();
          measured.add(sent.name, step, took, limit);
          if (took.content === null) await picture(app, testInfo, `${sent.name}, ${step}`);
          const times = await sent.arrived(app, text);
          if (times !== 1)
            measured.failed(sent.name, `${step}, arrived`, 1, `arrived ${times} times, not once`);
        } catch (error) {
          app.line.recover();
          measured.failed(sent.name, step, limit, error);
          await picture(app, testInfo, `${sent.name}, ${step}`);
        } finally {
          await sent.after?.(app);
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
