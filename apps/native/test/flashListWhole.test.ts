/** The whole list (`patches/@shopify%2Fflash-list`) as older messages land above the reader. Its parts: `flashListHold.test.ts`. */
import { afterAll, expect, test } from "bun:test";
import { screen, scrollTo } from "./fakeViews";
import { openPage, type Row, wholeList } from "./wholeList";

const page = openPage();
afterAll(page.close);

/** Rows by their number, the same objects each time, as a chat keeps them. */
const all: readonly Row[] = Array.from({ length: 200 }, (_, at) => ({ key: `r${at}` }));
const numberOf = (key: string) => Number(key.slice(1));
/** From a line to a long answer. */
const ofAllKinds = (key: string) => 40 + ((numberOf(key) * 37) % 11) * 45;
/** A chat opened at its end, with room above it while there are older messages. */
const CHAT = { header: 994, heightOf: ofAllKinds };
const atItsEnd = (data: readonly Row[]) => ({
  data,
  initialScrollIndex: data.length - 1,
  initialScrollIndexParams: { toEnd: true },
  maintainVisibleContentPosition: {},
});

test("older messages land: what is on the screen stays where it is, and none of it is drawn again", async () => {
  const list = await wholeList(CHAT, atItsEnd(all.slice(100, 160)));
  await list.scroll(8_000);
  const before = list.onScreen();
  expect(before.length).toBeGreaterThan(1);
  list.drawn();
  await list.draw(atItsEnd(all.slice(60, 160)));
  await list.wait(300);
  expect(list.onScreen()).toEqual(before);
  expect(list.drawn().filter((key) => numberOf(key) >= 100)).toEqual([]);
  await list.close();
});

test("older rows that React began to draw and dropped leave the list as it was", async () => {
  const list = await wholeList(CHAT, atItsEnd(all.slice(100, 160)));
  await list.scroll(8_000);
  const before = list.onScreen();
  await list.drawInVain(atItsEnd(all.slice(60, 160)));
  await list.draw({ extraData: 1 });
  expect(list.onScreen()).toEqual(before);
  await list.close();
});

test("the reader at the top of a window that is higher than it was taken for gets the next one", async () => {
  let asked = 0;
  const windowFrom = (from: number) => ({ data: all.slice(from, 150) });
  // Lines so far; above them eight answers, 2,400 pt in truth and 800 by the height of those lines.
  const heightOf = (key: string) => (numberOf(key) < 100 ? 300 : 100);
  const list = await wholeList(
    { header: 40, heightOf },
    {
      ...windowFrom(100),
      onStartReached: () => {
        asked += 1;
      },
      onStartReachedThreshold: 2,
      maintainVisibleContentPosition: { startRenderingFromBottom: true },
    },
  );
  await list.scroll(0);
  expect(asked).toBe(1);
  await list.draw(windowFrom(92));
  await list.wait(300);
  await list.scroll(0);
  expect(list.onScreen()[0]?.key).toBe("r92");
  expect(asked).toBeGreaterThan(1);
  await list.close();
});

test("a quick scroll that ends just after older messages landed shows the rows it ended at", async () => {
  const list = await wholeList(CHAT, atItsEnd(all.slice(100, 160)));
  await list.scroll(8_000);
  await list.draw(atItsEnd(all.slice(60, 160)));
  // Three pictures more, within a tenth of a second.
  for (let pictures = 3; pictures > 0; pictures--) {
    scrollTo(screen.offset - 1_500);
    await list.wait(16);
  }
  const rested = screen.offset;
  await list.wait(500);
  expect(screen.offset).toBe(rested);
  const shown = list.onScreen();
  expect(shown[0]?.top).toBeLessThanOrEqual(0);
  expect((shown.at(-1)?.top ?? 0) + ofAllKinds(shown.at(-1)?.key ?? "r0")).toBeGreaterThanOrEqual(
    screen.height,
  );
  await list.close();
});

test("a scroll told late, from before older messages landed, does not take the list to where nothing is", async () => {
  const list = await wholeList(CHAT, atItsEnd(all.slice(100, 160)));
  await list.scroll(8_000);
  const [before, place] = [list.onScreen(), list.place()];
  await list.draw(atItsEnd(all.slice(60, 160)));
  await list.tell(place);
  expect(list.empty()).toBeLessThan(1);
  await list.wait(500);
  expect(list.onScreen()).toEqual(before);
  await list.close();
});

test("a scroll told late is known by the room under the messages it was told with", async () => {
  let foot = 170;
  const ref: { current: { noteFoot(): void } | null } = { current: null };
  const list = await wholeList(
    { ...CHAT, foot },
    { ...atItsEnd(all.slice(100, 160)), ref, footHeight: () => foot },
  );
  const footIs = (height: number) => {
    foot = height;
    screen.foot = height;
    ref.current?.noteFoot();
  };
  await list.scroll(8_000);
  const before = list.onScreen();
  // The message box grows by a line, and by another as older messages land: iOS still tells of the room in between.
  footIs(192);
  const place = list.place();
  footIs(214);
  await list.draw(atItsEnd(all.slice(60, 160)));
  await list.tell(place);
  expect(list.empty()).toBeLessThan(1);
  await list.wait(500);
  expect(list.onScreen()).toEqual(before);
  await list.close();
});

test("the row at the top of the screen goes: the one under it stays where it is", async () => {
  const list = await wholeList(CHAT, atItsEnd(all.slice(100, 160)));
  await list.scroll(8_000);
  const [first, ...rest] = list.onScreen();
  expect(rest.length).toBeGreaterThan(0);
  await list.draw({ data: all.slice(100, 160).filter(({ key }) => key !== first?.key) });
  await list.wait(300);
  for (const { key, top } of rest)
    expect(list.onScreen().find((row) => row.key === key)?.top).toBeCloseTo(top);
  await list.close();
});

test("a row of which half a point shows at the top of the screen grows: what is read under it stays", async () => {
  const taller = new Map<string, number>();
  const heightOf = (key: string) => taller.get(key) ?? ofAllKinds(key);
  const list = await wholeList({ ...CHAT, heightOf }, atItsEnd(all.slice(100, 160)));
  await list.scroll(8_000);
  await list.scroll(screen.offset + (list.onScreen()[1]?.top ?? 0) - 0.5);
  const [first, second] = list.onScreen();
  expect(second?.top).toBeCloseTo(0.5);
  taller.set(first?.key ?? "", 900);
  await list.draw({ extraData: 1 });
  await list.wait(300);
  expect(list.onScreen().find(({ key }) => key === second?.key)?.top).toBeCloseTo(0.5);
  await list.close();
});

test("a chat of a few lines keeps them over the message box, however far up it is scrolled", async () => {
  const [header, foot] = [130, 170];
  const list = await wholeList(
    { header, foot, heightOf: () => 60 },
    {
      ...atItsEnd(all.slice(0, 3)),
      maintainVisibleContentPosition: { startRenderingFromBottom: true },
      footHeight: () => foot,
    },
  );
  await list.scroll(0);
  const last = () => (list.onScreen().at(-1)?.top ?? Number.NaN) + 60;
  expect(last()).toBeCloseTo(screen.height - foot);
  await list.draw({ data: all.slice(0, 5) });
  await list.wait(500);
  expect(list.onScreen().map(({ key }) => key)).toEqual(["r0", "r1", "r2", "r3", "r4"]);
  expect(last()).toBeCloseTo(screen.height - foot);
  await list.close();
});
