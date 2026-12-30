/**
 * A chat opened where it was left (`heldPlace.ts`) in the whole list, while iOS is at work on something else for up to
 * two and a half seconds and rows go on landing: what the list asked of it then happens all at once, late.
 */
import { afterAll, expect, test } from "bun:test";
import type { FlashListRef } from "@shopify/flash-list";
import type { ScrollViewInstance } from "react-native";
import { HeldPlace } from "../src/heldPlace";
import { anyChat, type ChatRow } from "./anyChat";
import { iosIsFree, screen } from "./fakeViews";
import { openPage, wholeList } from "./wholeList";

const page = openPage();
afterAll(page.close);

const FRAME_MS = 16;

/** Opens a chat at one of its rows, as `ChatScreen` does; its list is drawn once. */
async function openedAtItsPlace({ some, rows, heightOf }: ReturnType<typeof anyChat>) {
  let data = rows(some(20, 90));
  const at = some(3, data.length - 3);
  const { key } = data[at] as ChatRow;
  const into = some(0, heightOf(key) - 1);
  const ref: { current: FlashListRef<ChatRow> | null } = { current: null };
  let content = 0;
  const held: HeldPlace = new HeldPlace(
    {
      top: () => ref.current?.getAbsoluteLastScrollOffset() ?? null,
      lowest: () => Math.max(0, content - screen.height),
      layout: (row) => {
        const layout = ref.current?.getLayout(row);
        if (ref.current === null || layout === undefined) return null;
        const y = ref.current.getFirstItemOffset() + layout.y;
        return { y, height: layout.height, measured: layout.isHeightMeasured === true };
      },
      scrollTo: (y, answers) => {
        const view = ref.current?.getNativeScrollRef() as unknown as ScrollViewInstance | null;
        view?.scrollTo({ x: answers ? 0.005 : 0, y, animated: false });
      },
      toEnd: () => undefined,
    },
    () => undefined,
  );
  const list = await wholeList(
    { header: some(80, 1_300), foot: 170, heightOf },
    {
      ref,
      data,
      getItemType: ({ kind }: ChatRow) => kind,
      initialScrollIndex: at,
      initialScrollIndexParams: { viewOffset: into },
      maintainVisibleContentPosition: { startRenderingFromBottom: true },
      footHeight: () => 170,
      onScroll: ({
        nativeEvent,
      }: {
        nativeEvent: Record<"contentOffset" | "contentSize", never>;
      }) => {
        content = (nativeEvent.contentSize as { height: number }).height;
        held.told((nativeEvent.contentOffset as { y: number }).y);
      },
      onCommitLayoutEffect: () => held.laid(),
      onLoad: () =>
        setTimeout(() => {
          const row = () => data.findIndex((one) => one.key === key);
          held.keep({ row, into: (height) => Math.min(into, height) });
          held.hold();
        }),
    },
    0,
  );
  let drawings = 0;
  return {
    list,
    held,
    /** How far off its place the chat stands, unless the list ends there. */
    off() {
      const top = list.views().find((view) => view.key === key)?.top ?? Number.NaN;
      const atEnd = content - screen.height - screen.offset < 2;
      return atEnd && top > -into ? 0 : Math.abs(Math.round(top + into));
    },
    land: (above: number, below: number) => {
      data = [...rows(above), ...data, ...rows(below)];
      return list.draw({ data, extraData: ++drawings });
    },
  };
}

test("a chat stands where it was left, however long iOS was busy as it opened", async () => {
  for (let seed = 1; seed <= 80; seed++) {
    const chat = anyChat(seed);
    const { some, chance } = chat;
    const { list, held, off, land } = await openedAtItsPlace(chat);
    await list.wait(some(0, 12) * FRAME_MS);
    screen.busy = true;
    for (let landings = some(1, 4); landings > 0; landings--) {
      for (let frames = some(1, 40); frames > 0; frames--) await list.passes();
      await land(chance(0.4) ? some(1, 40) : 0, some(0, 3));
    }
    iosIsFree();
    await list.tell();
    await list.wait(800);
    expect({ seed, off: off(), empty: list.empty() > 1, held: held.held }).toEqual({
      seed,
      off: 0,
      empty: false,
      held: false,
    });
    await list.close();
  }
});
