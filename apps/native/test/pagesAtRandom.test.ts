/**
 * Random courses for what a chat's page shows. A phone and a browser have a chat open on the app's own server parts,
 * over a stand-in for omp, while messages are sent, replies written, and lines drop at any moment. At rest a page has to
 * show what one opened at that moment shows; on the way, nothing may stand twice, or go and come back.
 *
 * A course that goes wrong is printed whole, with as few steps as still go wrong. `COURSE=<seed>` runs that one,
 * `COURSES=<from>-<to>` those.
 */
import { afterAll, beforeAll, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Clock } from "./pages/clock";
import { Course, type Plan, planOf, shortest } from "./pages/course";
import { beginPages, endPages } from "./pages/window";

const clock = new Clock();
const folder = mkdtempSync(join(tmpdir(), "pages-at-random-"));

/** What the course on its way left unheard: in a page, an error nobody catches. */
let unheard: ((failure: unknown) => void) | null = null;
const hears = (failure: unknown): void => unheard?.(failure);

beforeAll(async () => {
  await clock.disk.begins(join(folder, "any"));
  process.on("unhandledRejection", hears);
  beginPages();
  clock.begin();
});
afterAll(() => {
  process.off("unhandledRejection", hears);
  clock.end();
  clock.disk.ends();
  endPages();
  rmSync(folder, { recursive: true, force: true });
});

const [from, to] = ((): readonly [number, number] => {
  const { COURSE, COURSES } = process.env;
  if (COURSE !== undefined) return [Number(COURSE), Number(COURSE)];
  const [first = "1", last = "200"] = (COURSES ?? "1-200").split("-");
  return [Number(first), Number(last)];
})();

async function goes(plan: Plan): Promise<Course> {
  const course = new Course(clock, plan, folder);
  unheard = (failure) => {
    course.wrong.push(
      `nobody heard: ${failure instanceof Error ? failure.stack : String(failure)}`,
    );
  };
  await course.runs().catch((failure: unknown) => {
    course.wrong.push(`it broke: ${failure instanceof Error ? failure.stack : String(failure)}`);
  });
  return course;
}

test(`the pages of a chat, over ${to - from + 1} courses`, async () => {
  const most = Number(process.env.MOST ?? 1);
  const found: string[] = [];
  let failed = 0;
  const kinds = new Map<string, number[]>();
  for (let seed = from; seed <= to; seed += 1) {
    const plan = planOf(seed);
    const course = await goes(plan);
    if (from === to) console.log(course.story.join("\n"));
    if (course.wrong.length === 0) continue;
    failed += 1;
    const kind = (course.wrong[0] ?? "")
      .replace(/\d+/g, "N")
      .replace(/"[^"]*"/g, "…")
      .slice(0, 70);
    kinds.set(kind, [...(kinds.get(kind) ?? []), seed]);
    if (found.length >= most) continue;
    const less = await shortest(plan, async (each) => (await goes(each)).wrong.length > 0);
    const last = await goes(less);
    found.push(`course ${seed}:\n${last.story.join("\n")}\n${last.wrong.join("\n")}`);
  }
  if (failed === 0) return;
  const list = [...kinds].map(
    ([kind, seeds]) => `${seeds.length} × ${kind} (${seeds.slice(0, 5)})`,
  );
  throw new Error(`${failed} courses went wrong\n${list.join("\n")}\n\n${found.join("\n\n")}`);
}, 3_600_000);
