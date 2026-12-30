/** A tap on the clock in the whole list (`patches/@shopify%2Fflash-list`): its way to the top (`wayToTop.ts`). */
import { afterAll, expect, test } from "bun:test";
import type { FlashListRef } from "@shopify/flash-list";
import { act, createRef } from "react";
import type { ScrollViewInstance } from "react-native";
import { WayToTop } from "../src/wayToTop";
import { screen } from "./fakeViews";
import { openPage, type Row, wholeList } from "./wholeList";

const page = openPage();
afterAll(page.close);

/** Rows by their number, the same objects each time, as a chat keeps them. */
const all: readonly Row[] = Array.from({ length: 300 }, (_, at) => ({ key: `r${at}` }));
const numberOf = (key: string) => Number(key.slice(1));
/** From a line to a long answer. */
const heightOf = (key: string) => 40 + ((numberOf(key) * 37) % 11) * 45;
/** With the room for older messages over the first one (its bar: 120). */
const GOAL = screen.height;
const chat = { header: GOAL + 120, heightOf };

/** A chat opened at its end, and the way to its top. */
async function chatAtItsEnd(data: readonly Row[]) {
  const ref = createRef<FlashListRef<Row>>();
  const said = { ended: 0, empty: 0 };
  const look = () => {
    said.empty = Math.max(said.empty, list.empty());
  };
  const way = new WayToTop(
    () => ref.current as FlashListRef<unknown> | null,
    (y, animated) => {
      const view = ref.current?.getNativeScrollRef() as unknown as ScrollViewInstance;
      view.scrollTo({ y, animated });
      look();
    },
    () => {
      said.ended += 1;
    },
  );
  const at = (rows: readonly Row[]) => ({
    data: rows,
    initialScrollIndex: rows.length - 1,
    initialScrollIndexParams: { toEnd: true },
    maintainVisibleContentPosition: {},
  });
  const list = await wholeList(chat, {
    ...at(data),
    ref,
    onCommitLayoutEffect: () => way.laidOut(),
  });
  return {
    ...list,
    said,
    way,
    older: (rows: readonly Row[]) => list.draw(at(rows)),
    tap: () => act(async () => way.begins(GOAL)),
    /** Picture by picture; the most of the screen that stood empty in any of them since it was asked last. */
    async watch(ms: number) {
      await list.wait(ms, look);
      const { empty } = said;
      said.empty = 0;
      return empty;
    },
  };
}

test("a tap on the clock takes a long chat to its first message, and no moment of the way is empty", async () => {
  const list = await chatAtItsEnd(all);
  expect(screen.offset).toBeGreaterThan(50_000);
  list.drawn();
  await list.tap();
  expect(await list.watch(600)).toBe(0);
  expect(screen.offset).toBe(GOAL);
  expect(list.onScreen()[0]).toEqual({ key: "r0", top: 120 });
  // Of the three hundred only those it comes to, once each.
  const drawn = list.drawn();
  expect(new Set(drawn).size).toBe(drawn.length);
  expect(drawn.length).toBeLessThan(25);
  await list.close();
});

test("from a screen away it goes there through all that lies between", async () => {
  const list = await chatAtItsEnd(all);
  await list.scroll(GOAL + 1_200);
  await list.tap();
  expect(await list.watch(100)).toBe(0);
  expect(screen.offset).toBeGreaterThan(GOAL + 500);
  expect(await list.watch(500)).toBe(0);
  expect(screen.offset).toBe(GOAL);
  await list.close();
});

test("where the list was, told late, does not bring that place's rows back", async () => {
  const list = await chatAtItsEnd(all);
  const before = list.place();
  await act(async () => {
    list.way.begins(GOAL);
    screen.onScroll?.({
      nativeEvent: {
        contentOffset: { x: 0, y: before.y - 200 },
        contentSize: { width: screen.width, height: before.content },
        layoutMeasurement: { width: screen.width, height: screen.height },
      },
    });
  });
  expect(await list.watch(600)).toBe(0);
  expect(screen.offset).toBe(GOAL);
  await list.close();
});

test("older messages that land once it is there are drawn only where they are near, and the first one stays", async () => {
  const list = await chatAtItsEnd(all.slice(100));
  await list.tap();
  await list.watch(600);
  expect(list.onScreen()[0]).toEqual({ key: "r100", top: 120 });
  list.drawn();
  await list.older(all);
  expect(await list.watch(300)).toBe(0);
  expect(list.onScreen().find(({ key }) => key === "r100")?.top).toBe(120);
  expect(list.drawn().length).toBeLessThan(12);
  await list.close();
});

test("it is over once at the top, or when something else takes the list", async () => {
  const list = await chatAtItsEnd(all);
  await list.tap();
  await list.watch(1_200);
  expect(list.said.ended).toBe(1);
  // There already.
  await list.tap();
  expect(list.said.ended).toBe(2);
  await list.watch(1_200);
  expect(list.said.ended).toBe(2);
  await list.scroll(9_000);
  await list.tap();
  list.way.stops();
  await list.watch(1_200);
  expect(list.said.ended).toBe(2);
  await list.close();
});
