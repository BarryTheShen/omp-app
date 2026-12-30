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

test("a chat left while it glides opens again where it was", async () => {
  chatOf("left", rows(60));
  chatOf("other", rows(5));
  page = await open("left");
  await flicks(page, -60);
  await page.pictures(25);
  expect(phone.momentum).not.toBe(0);
  const read = seen()[0];
  await page.show("other");
  await page.pictures(30);
  await page.show("left");
  await page.pictures(60);
  expect(seen()[0]?.key).toBe(read?.key ?? "");
});

test("rows that turn out shorter on the way to the latest leave no empty screen", async () => {
  const first = [...rows(60), row(1_500), row(300)];
  const chat = chatOf("jump", first);
  page = await open("jump");
  await flicks(page, -110);
  await page.pictures(200);
  expect(below()).toBeGreaterThan(1_000);
  await page.presses("Jump to latest");
  // It goes on to where the end was as it set out.
  await page.pictures(25);
  await chat.set(first.map((one) => (one === first.at(-2) ? resized(one, 700) : one)));
  await page.pictures(80);
  expect(below()).toBe(0);
});

test("rows above that turn out shorter leave the text of a reader near the end where it is", async () => {
  const first = [...rows(40), row(1_500), row(900), row(700)];
  const chat = chatOf("above", first);
  page = await open("above");
  touches(-40);
  await page.pictures(12);
  letsGo(0);
  await page.pictures(40);
  const read = seen()[0];
  expect(read?.height).toBe(900);
  await chat.set(first.map((one) => (one.key === first.at(-3)?.key ? resized(one, 600) : one)));
  await page.pictures(1);
  expect(seen().find(({ key }) => key === read?.key)?.top).toBe(read?.top ?? 0);
  await page.pictures(60);
  expect(seen().find(({ key }) => key === read?.key)?.top).toBe(read?.top ?? 0);
});
