/** What a reader does with a chat, on the whole screen; run by `chatScreen.test.ts`, in a process of its own. */
import { afterEach, expect, test } from "bun:test";
import { below, letsGo, phone, seen, touches } from "./phone";
import { chatOf, open, resized, row, rows } from "./screen";

type Page = Awaited<ReturnType<typeof open>>;
let page: Page;
afterEach(() => page.close());

const flicks = async ({ pictures }: Page, by: number) => {
  touches(by);
  await pictures(6);
  letsGo(by);
  await pictures(5);
  expect(phone.momentum).not.toBe(0);
};

test("a chat opens at its end, and stays there with each new row", async () => {
  const first = rows(60);
  const chat = chatOf("end", first);
  page = await open("end");
  expect(below()).toBe(0);
  await chat.set([...first, row(300)]);
  await page.pictures(5);
  expect(below()).toBe(0);
  expect(seen().at(-1)?.height).toBe(300);
});

test("a message sent while the list still glides from a flick shows", async () => {
  const first = rows(60);
  const chat = chatOf("flick", first);
  page = await open("flick");
  await flicks(page, -60);
  await page.sends();
  await chat.set([...first, row(80)]);
  await page.pictures(150);
  expect(below()).toBe(0);
});

test("a message sent on the way to the top after a tap on the clock shows", async () => {
  const first = rows(60);
  const chat = chatOf("clock", first);
  page = await open("clock");
  await page.tapsClock();
  await page.pictures(3);
  await page.sends();
  await chat.set([...first, row(80)]);
  await page.pictures(150);
  expect(below()).toBe(0);
});
