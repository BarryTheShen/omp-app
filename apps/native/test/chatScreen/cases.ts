/** What a reader does with a chat, on the whole screen; run by `chatScreen.test.ts`, in a process of its own. */
import { afterEach, expect, test } from "bun:test";
import { below, empty, letsGo, phone, seen, touches, type } from "./phone";
import { chatOf, open, resized, row, rows } from "./screen";

type Page = Awaited<ReturnType<typeof open>>;
let page: Page;
afterEach(async () => {
  await page.close();
  type.drawn.is(1);
  type.told.is(1);
});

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

test("rows that turn out shorter above and below such a reader leave the chat at its end", async () => {
  const first = [...rows(40), row(1_500), row(900), row(700)];
  const chat = chatOf("both", first);
  page = await open("both");
  touches(-40);
  await page.pictures(12);
  letsGo(0);
  await page.pictures(40);
  expect(below()).toBeGreaterThan(300);
  const [above, under] = [first.at(-3), first.at(-1)];
  await chat.set(
    first.map((one) =>
      one === above ? resized(one, 600) : one === under ? resized(one, 100) : one,
    ),
  );
  await page.pictures(1);
  expect(below()).toBe(0);
});

/** A chat read from far above its end, and the most that stood empty in any picture since. */
const fromFarUp = async (name: string) => {
  const first = rows(120);
  const chat = chatOf(name, first);
  page = await open(name);
  for (let flick = 0; flick < 3; flick++) {
    await flicks(page, -110);
    await page.pictures(200);
  }
  expect(below()).toBeGreaterThan(5 * 874);
  const latest = async (count: number, each: (at: number) => Promise<void> = async () => {}) => {
    let most = 0;
    for (let at = 0; at < count; at++) {
      await each(at);
      await page.pictures(1);
      most = Math.max(most, empty());
    }
    return most;
  };
  return { first, chat, latest };
};

test("from far up the latest comes without an empty picture, within half a second", async () => {
  const { latest } = await fromFarUp("far");
  await page.presses("Jump to latest");
  expect(await latest(32)).toBe(0);
  expect(below()).toBe(0);
  expect(await latest(60)).toBe(0);
  expect(below()).toBe(0);
});

test("the way to the latest holds as omp writes on and as older messages land", async () => {
  const { first, chat, latest } = await fromFarUp("busy");
  let now = [...first, row(40)];
  await chat.set(now);
  await page.presses("Jump to latest");
  const writes = async (at: number) => {
    if (at === 8) now = [...rows(30), ...now];
    if (at > 40 || at % 3 !== 0) return;
    now = now.map((one, place) => (place === now.length - 1 ? resized(one, 40 + 20 * at) : one));
    await chat.set(now);
  };
  expect(await latest(100, writes)).toBe(0);
  expect(below()).toBe(0);
});

test("a finger on the way to the latest keeps the list", async () => {
  const { first, chat, latest } = await fromFarUp("held");
  await page.presses("Jump to latest");
  await latest(6);
  touches(-30);
  await latest(20);
  letsGo(0);
  await latest(5);
  const [read] = seen();
  expect(below()).toBeGreaterThan(300);
  await chat.set([...first, row(80)]);
  expect(await latest(90)).toBe(0);
  expect(seen()[0]).toEqual(read as NonNullable<typeof read>);
});

for (const first of ["told", "drawn"] as const)
  test(`another size of type leaves the text being read at the top of the screen (${first} first)`, async () => {
    const tall = Array.from({ length: 40 }, (_, at) => row(at % 2 === 0 ? 1_400 : 60));
    chatOf(`type ${first}`, tall);
    page = await open(`type ${first}`);
    await flicks(page, -90);
    await page.pictures(200);
    for (const size of [1.6, 0.8, 1]) {
      const [read] = seen();
      if (read === undefined) throw new Error("nothing is read");
      const part = -read.top / read.height;
      await page.typeIs(size, first);
      await page.pictures(90);
      const [now] = seen();
      expect(now?.key).toBe(read.key);
      expect(-(now?.top ?? 0) / (now?.height ?? 1)).toBeCloseTo(part, 2);
      expect(empty()).toBe(0);
    }
  });
