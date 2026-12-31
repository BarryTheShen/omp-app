/**
 * Random courses for the lists of chats. A phone and a browser show the list, the inbox and the dashboard's counts on the
 * app's own server parts, over a stand-in for omp, while chats are begun, renamed, pinned and deleted, work, rest and are
 * named, and lines and servers end at any moment. On the way no row goes back to what it was, goes away and comes, or
 * stands twice; at rest a page has to show what one opened at that moment shows, and what the machine has.
 *
 * Each takes a fifth of a second, so the suite runs twenty; run a few thousand after a change of the lists.
 *
 * A course that goes wrong is printed whole, with as few steps as still go wrong. `COURSE=<seed>` runs that one,
 * `COURSES=<from>-<to>` those, `MOST=<n>` prints so many, `ONLY=<step>,<step>` and `LESS=<step>` choose what happens;
 * `TRACE=1` tells every drawing too, and `SAYS=1` which course runs: an error nobody catches ends the test with no story.
 */
import { afterAll, beforeAll, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Course, type Plan, planOf, shortest } from "./lists/course";
import { Clock } from "./pages/clock";
import { beginPages, endPages } from "./pages/window";

const clock = new Clock();
const folder = mkdtempSync(join(tmpdir(), "lists-at-random-"));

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
  const [first = "1", last = "20"] = (COURSES ?? "1-20").split("-");
  return [Number(first), Number(last)];
})();

async function goes(plan: Plan): Promise<Course> {
  if (process.env.SAYS !== undefined)
    console.log(`course ${plan.seed}, ${plan.steps.length} steps`);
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

const kindOf = (course: Course): string =>
  (course.wrong[0] ?? "")
    .replace(/\d+x?/g, "N")
    .replace(/"[^"]*"/g, "…")
    .slice(0, 110);

test(`the lists of chats, over ${to - from + 1} courses`, async () => {
  const most = Number(process.env.MOST ?? 1);
  const found: string[] = [];
  let failed = 0;
  const kinds = new Map<string, number[]>();
  for (let seed = from; seed <= to; seed += 1) {
    const plan = planOf(seed);
    const course = await goes(plan);
    if (process.env.COURSE !== undefined) console.log(course.story.join("\n"));
    if (course.wrong.length === 0) continue;
    failed += 1;
    const kind = kindOf(course);
    const before = kinds.get(kind) ?? [];
    kinds.set(kind, [...before, seed]);
    // One of each kind, or as many as are asked for.
    if (found.length >= most || before.length > 0) continue;
    const less = await shortest(plan, async (each) => kindOf(await goes(each)) === kind);
    const last = await goes(less);
    const { phone, browser, chats, hasLarge, isReadyAhead, readsMs } = less;
    found.push(
      `course ${seed}: ${JSON.stringify({ phone, browser, chats, hasLarge, isReadyAhead, readsMs })}\n${last.story.join("\n")}\n${last.wrong.join("\n")}`,
    );
  }
  console.log(`${failed} of ${to - from + 1} courses went wrong`);
  if (failed === 0) return;
  const list = [...kinds].map(
    ([kind, seeds]) => `${seeds.length} × ${kind} (${seeds.slice(0, 5)})`,
  );
  throw new Error(`${failed} courses went wrong\n${list.join("\n")}\n\n${found.join("\n\n")}`);
}, 3_600_000);
