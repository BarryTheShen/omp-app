/** The whole list (`patches/@shopify%2Fflash-list`) as older messages land above the reader. Its parts: `flashListHold.test.ts`. */
import { afterAll, expect, test } from "bun:test";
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
  // (The list hears no scroll for a tenth of a second after it kept its place.)
  await list.wait(300);
  await list.scroll(0);
  expect(list.onScreen()[0]?.key).toBe("r92");
  expect(asked).toBeGreaterThan(1);
  await list.close();
});
