/** "Jump to latest" in the whole list (`patches/@shopify%2Fflash-list`): its way to the end (`wayToEnd.ts`). */
import { afterAll, expect, test } from "bun:test";
import type { FlashListRef } from "@shopify/flash-list";
import { act, createRef } from "react";
import type { ScrollViewInstance } from "react-native";
import { WayToEnd } from "../src/wayToEnd";
import { screen } from "./fakeViews";
import { openPage, type Row, wholeList } from "./wholeList";

const page = openPage();
afterAll(page.close);

const all: readonly Row[] = Array.from({ length: 300 }, (_, at) => ({ key: `r${at}` }));
/** From a line to a long answer. */
const heightOf = (key: string) => 40 + ((Number(key.slice(1)) * 37) % 11) * 45;

/** A chat that stands at its top, and the way to its end. */
async function chatAtItsTop() {
  const ref = createRef<FlashListRef<Row>>();
  const said = { ended: 0, empty: 0 };
  const look = () => {
    said.empty = Math.max(said.empty, list.empty());
  };
  const way = new WayToEnd(
    () => ref.current,
    (y, animated) => {
      const view = ref.current?.getNativeScrollRef() as unknown as ScrollViewInstance;
      view.scrollTo({ y, animated });
      look();
    },
    () => {
      said.ended += 1;
    },
  );
  const list = await wholeList(
    { header: 120, heightOf },
    {
      data: all,
      ref,
      maintainVisibleContentPosition: {},
      onCommitLayoutEffect: () => way.laidOut(),
    },
  );
  await list.wait(300);
  return {
    ...list,
    said,
    way,
    jumps: () => act(async () => way.begins()),
    below: () => list.place().content - screen.height - screen.offset,
    /** Picture by picture; the most of the screen that stood empty in any of them since it was asked last. */
    async watch(ms: number) {
      await list.wait(ms, look);
      const { empty } = said;
      said.empty = 0;
      return empty;
    },
  };
}

test("a long chat goes to its end, no moment of the way is empty, and only what it comes to is drawn", async () => {
  const list = await chatAtItsTop();
  expect(list.below()).toBeGreaterThan(20_000);
  list.drawn();
  await list.jumps();
  expect(list.way.goes).toBe(true);
  expect(await list.watch(600)).toBe(0);
  expect(list.below()).toBe(0);
  expect(new Set(list.drawn()).size).toBeLessThan(25);
  expect(list.way.goes).toBe(false);
  expect(list.said.ended).toBe(1);
  await list.close();
});

test("from a screen away it goes there through all that lies between", async () => {
  const list = await chatAtItsTop();
  await list.jumps();
  await list.watch(600);
  await list.scroll(screen.offset - 1_000);
  await list.jumps();
  expect(await list.watch(60)).toBe(0);
  expect(list.below()).toBeGreaterThan(500);
  expect(await list.watch(600)).toBe(0);
  expect(list.below()).toBe(0);
  await list.close();
});

test("where the list was, told late, does not bring that place's rows back", async () => {
  const list = await chatAtItsTop();
  const { y, content } = list.place();
  await act(async () => {
    list.way.begins();
    screen.onScroll?.({
      nativeEvent: {
        contentOffset: { x: 0, y: y + 200 },
        contentSize: { width: screen.width, height: content },
        layoutMeasurement: { width: screen.width, height: screen.height },
      },
    });
  });
  expect(await list.watch(600)).toBe(0);
  expect(list.below()).toBe(0);
  await list.close();
});

test("something else takes the list: nothing is told of its end, and it stays", async () => {
  const list = await chatAtItsTop();
  await list.jumps();
  list.way.stops();
  expect(list.way.goes).toBe(false);
  await list.watch(600);
  expect(list.said.ended).toBe(0);
  await list.close();
});
