/**
 * What the lists of chats show while an answer is on its way and something else happens: the short courses that random ones
 * (`listsAtRandom.test.ts`) were cut down to.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Browser, newDevices, type Page, Phone } from "./lists/page";
import { type Chat, World } from "./lists/world";
import { Clock } from "./pages/clock";
import { beginPages, endPages } from "./pages/pages";

const clock = new Clock();
const folder = mkdtempSync(join(tmpdir(), "lists-on-the-way-"));
let world: World;
const pages: Page[] = [];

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
beforeEach(() => {
  newDevices();
  world = new World(clock, folder, false);
});
afterEach(async () => {
  for (const page of pages.splice(0)) page.ends();
  world.server?.ends(false);
  for (const { omp } of world.chats.values()) omp?.dies();
  await clock.passes(1_000);
  await world.server?.written();
  clock.clears();
  clock.reading = 0;
});

/** A chat with a message and its answer. */
function chatOf(text: string): Chat {
  const chat = world.newChat(world.work);
  const said = (role: string, words: string) =>
    chat.file.add(chat.file.end, {
      type: "message",
      message: { role, content: [{ type: "text", text: words }], timestamp: clock.now },
    });
  said("user", text);
  said("assistant", "r");
  chat.file.makes();
  chat.file.write();
  return chat;
}

async function opens<Of extends Page>(page: Of): Promise<Of> {
  pages.push(page);
  page.starts();
  await clock.passes(1_500);
  return page;
}

/** Everything the page's list showed from now on, each once in a row. */
function shownBy(page: Page): string[] {
  const shown: string[] = [];
  clock.onBreath = () => {
    const now = page.rows
      .map(({ section, name, mark }) => `${section}: ${name}${mark === null ? "" : `, ${mark}`}`)
      .join("; ");
    if (now !== shown.at(-1)) shown.push(now);
  };
  return shown;
}

describe.each([
  ["a phone", (of: World) => new Phone(of, "phone")],
  ["a browser", (of: World) => new Browser(of, "browser")],
] as const)("on %s", (_, page) => {
  test("a chat pinned while the pins are still read stays pinned", async () => {
    const chat = chatOf("the chat");
    await world.serves();
    const one = page(world);
    await opens(one);
    one.ends();
    world.readsMs = () => 400;
    one.starts();
    // The list it kept is there at once; the pins are asked for as the line opens.
    await clock.passes(150);
    world.readsMs = () => 4;
    void one.pins(chat.id, true);
    await clock.passes(32);
    const shown = shownBy(one);
    await clock.passes(3_000);
    expect(shown).toEqual(["Pinned: the chat"]);
  });
});
