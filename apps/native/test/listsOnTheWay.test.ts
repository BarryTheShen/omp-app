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
import { beginPages, endPages } from "./pages/window";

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
function chatOf(text: string, folder = world.work): Chat {
  const chat = world.newChat(folder);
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
  test("a chat that came to rest while the list was read does not work again", async () => {
    const chat = chatOf("the work");
    await world.serves();
    const one = await opens(page(world));
    one.opens(chat.id);
    await clock.passes(2_000);
    one.does((front) => front.send("go on"));
    await clock.passes(3_000);
    const shown = shownBy(one);
    world.readsMs = () => 400;
    // The list is read, for its new name; what the server read then is on its way as the reply ends.
    chat.omp?.isNamed("Work", "auto");
    await clock.passes(300);
    one.does((front) => front.stop());
    await clock.passes(3_000);
    const rested = shown.findIndex((each) => !each.includes("running"));
    expect(shown.slice(rested).filter((each) => each.includes("running"))).toEqual([]);
    expect(shown.at(-1)).toBe("Chats: Work");
  });

  test("a chat whose reply ends stands above those that ended before it, at once", async () => {
    const [first, second] = [chatOf("the first"), chatOf("the second")];
    await world.serves();
    const one = await opens(page(world));
    const other = await opens(new Phone(world, "other phone"));
    one.opens(first.id);
    other.opens(second.id);
    await clock.passes(2_000);
    one.does((front) => front.send("go on"));
    await clock.passes(1_000);
    other.does((front) => front.send("go on"));
    await clock.passes(3_000);
    other.does((front) => front.stop());
    await clock.passes(3_000);
    const shown = shownBy(one);
    one.does((front) => front.stop());
    await clock.passes(3_000);
    expect(shown).toEqual([
      "Chats: the first, running; Chats: the second",
      "Chats: the first; Chats: the second",
    ]);
  });

  test("a chat of another folder has its new name while it works", async () => {
    const chat = chatOf("the work", world.other);
    await world.serves();
    const other = await opens(new Phone(world, "other phone"));
    other.opens(chat.id);
    await clock.passes(2_000);
    other.does((front) => front.send("go on"));
    await clock.passes(3_000);
    const one = await opens(page(world));
    const named = () => one.now.running.map(({ title }) => title);
    expect(named()).toEqual(["the work"]);
    chat.omp?.isNamed("Work", "auto");
    await clock.passes(1_000);
    expect(named()).toEqual(["Work"]);
  });

  test("a persistent agent deleted on another device does not stand under Chats on its way out", async () => {
    const chat = chatOf("the agent");
    chatOf("another");
    await world.serves();
    const one = await opens(page(world));
    const other = await opens(new Phone(world, "other phone"));
    void other.moves(chat.id, true);
    await clock.passes(2_000);
    const shown = shownBy(one);
    void other.deletes(chat.id);
    await clock.passes(3_000);
    expect(shown).toEqual(["Agents: the agent; Chats: another", "Chats: another"]);
  });

  test("a chat just made an agent here and deleted on another device is gone", async () => {
    const chat = chatOf("the agent");
    chatOf("another");
    await world.serves();
    const one = await opens(page(world));
    const other = await opens(new Phone(world, "other phone"));
    void one.moves(chat.id, true);
    await clock.passes(160);
    const shown = shownBy(one);
    void other.deletes(chat.id);
    await clock.passes(3_000);
    expect(shown).toEqual(["Agents: the agent; Chats: another", "Chats: another"]);
  });

  test("a chat made an agent and deleted right after it is gone", async () => {
    const chat = chatOf("the agent");
    chatOf("another");
    await world.serves();
    const one = await opens(page(world));
    void one.moves(chat.id, true);
    await clock.passes(320);
    const shown = shownBy(one);
    void one.deletes(chat.id);
    await clock.passes(3_000);
    expect(shown).toEqual(["Chats: another"]);
  });

  test("a page opened again has its pinned chats and its agents where they were, before it has read them", async () => {
    const [pinned, agent] = [chatOf("the pinned"), chatOf("the agent")];
    chatOf("another");
    await world.serves();
    const one = await opens(page(world));
    void one.pins(pinned.id, true);
    void one.moves(agent.id, true);
    await clock.passes(2_000);
    one.ends();
    world.readsMs = () => 400;
    const shown = shownBy(one);
    one.starts();
    await clock.passes(3_000);
    expect(shown.filter((each) => each !== "")).toEqual([
      "Agents: the agent; Pinned: the pinned; Chats: another",
    ]);
  });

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
