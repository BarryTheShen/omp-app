/**
 * Random courses for Workbench's threads. A phone and a browser work in them on the app's own server parts, over
 * stand-ins for the chats' programs, while agents post, ask and settle, lines drop, and the server ends at any moment. At
 * rest every word the person wrote stands once, in its thread or in its box, its chat heard it once, and a page shows what
 * one opened at that moment shows; on the way nothing may stand twice, or go and come back.
 *
 * A course that goes wrong is printed whole, with as few steps as still go wrong. `COURSE=<seed>` runs that one,
 * `COURSES=<from>-<to>` those, `ONLY=<names>` courses of those steps alone.
 */
import { afterAll, beforeAll, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Clock } from "./pages/clock";
import { beginPages, endPages } from "./pages/window";
import type { Course, Plan } from "./threads/course";

beginPages();
// Vite makes it a worker; older Buns look for the export it has there.
mock.module(`${import.meta.dir}/../../ui/src/panels/files/heic.worker.ts?worker`, () => ({
  default: class {},
}));
const { Course: Goes, planOf, shortest } = await import("./threads/course");
const clock = new Clock();
const folder = mkdtempSync(join(tmpdir(), "threads-at-random-"));

/** What the course on its way left unheard: in a page, an error nobody catches. */
let unheard: ((failure: unknown) => void) | null = null;
const hears = (failure: unknown): void => unheard?.(failure);

beforeAll(async () => {
  await clock.disk.begins(join(folder, "any"));
  process.on("unhandledRejection", hears);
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
  const [first = "1", last = "50"] = (COURSES ?? "1-50").split("-");
  return [Number(first), Number(last)];
})();

async function goes(plan: Plan): Promise<Course> {
  const course = new Goes(clock, plan, folder);
  const breaks = (how: string) => (failure: unknown) => {
    const why = failure instanceof Error ? `${failure.message}\n${failure.stack}` : String(failure);
    course.wrong.push(`${how}: ${why}`);
  };
  unheard = breaks("nobody heard");
  await course.runs().catch(breaks("it broke"));
  return course;
}

test(`Workbench's threads, over ${to - from + 1} courses`, async () => {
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
      .replace(/thread\d+|\d+/g, "N")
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
