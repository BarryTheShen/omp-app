/**
 * What a chat's page shows once its line is back after minutes in which another device went on with the chat. The server
 * tells a page only what the chat's file does not hold, so the page has to read the file again.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Clock } from "./pages/clock";
import { Browser, newDevices, type Page, Phone } from "./pages/pages";
import { Place } from "./pages/place";
import { linesOf } from "./pages/watch";
import { beginPages, endPages } from "./pages/window";

const clock = new Clock();
const folder = mkdtempSync(join(tmpdir(), "long-away-"));

beforeAll(async () => {
  await clock.disk.begins(join(folder, "any"));
  beginPages();
  clock.begin();
});
afterAll(() => {
  clock.end();
  clock.disk.ends();
  endPages();
  rmSync(folder, { recursive: true, force: true });
});

const lines = (page: Page): unknown[] => linesOf(page.now.entries);

/** A message sent from `page`, and omp's whole reply to it. */
async function says(place: Place, page: Page, text: string): Promise<void> {
  page.sends(text, false);
  await clock.passes(1_000);
  for (let steps = 0; place.omp?.phase !== "rests" && steps < 60; steps += 1) {
    place.omp?.goesOn(0.8);
    await clock.passes(300);
  }
  await clock.passes(1_000);
}

for (const away of ["browser", "phone"] as const)
  for (const isNew of [false, true])
    test(`a ${away} whose line was down for minutes shows what was said meanwhile, on ${isNew ? "a server started anew before" : "the same server"}`, async () => {
      newDevices();
      const place = new Place(clock, folder, `${away}-${isNew}`, false, 256);
      place.serves();
      const [here, there] =
        away === "browser"
          ? [new Browser(place, "browser"), new Phone(place, "phone")]
          : [new Phone(place, "phone"), new Browser(place, "browser")];
      there.starts();
      await clock.passes(3_000);
      await says(place, there, "message 1");
      await clock.passes(60_000);
      here.starts();
      await clock.passes(20_000);
      if (isNew) {
        place.server?.ends();
        await clock.passes(1_000);
        place.serves();
        await clock.passes(20_000);
      }
      here.way.off = true;
      here.line?.cut(0, 0);
      await says(place, there, "message 2");
      await clock.passes(60_000);
      here.way.off = false;
      await clock.passes(30_000);
      const [shown, said] = [lines(here), linesOf(place.file.entries)];
      for (const page of [here, there]) page.ends();
      place.server?.ends();
      place.omp?.dies();
      await clock.passes(1_000);
      clock.clears();
      expect(said).toHaveLength(4);
      expect(shown).toEqual(said);
    });

for (const away of ["browser", "phone"] as const)
  test(`a message sent from a ${away} as its line is back waits in the queue, though the server has no more of the events since`, async () => {
    newDevices();
    const place = new Place(clock, folder, `${away}-queue`, false, 16);
    place.serves();
    const here = away === "browser" ? new Browser(place, "browser") : new Phone(place, "phone");
    here.starts();
    await clock.passes(3_000);
    here.sends("message 1", false);
    await clock.passes(35_000);
    here.sends("message 2", false);
    await clock.passes(30);
    here.way.off = true;
    here.line?.cut(0, 0);
    // omp ends twice meanwhile, and goes on: more is told than the server keeps.
    place.crashes();
    await clock.passes(35_000);
    place.crashes();
    await clock.passes(60_000);
    here.sends("message 3", false);
    here.way.off = false;
    await clock.passes(20_000);
    const [{ queue, going }, waits] = [here.now, place.omp?.steering.map(({ text }) => text)];
    here.ends();
    place.server?.ends();
    place.omp?.dies();
    await clock.passes(1_000);
    clock.clears();
    expect(waits).toEqual(["message 3"]);
    expect(queue.steering).toEqual(["message 3"]);
    expect(going).toEqual([]);
  });
