/**
 * The whole list (`patches/@shopify%2Fflash-list`) through whatever may happen to a chat at rest, by chance: rows come, go,
 * grow and take each other's place, on the screen and off it, the room over and under them changes, and iOS tells late of
 * where it was. What the reader has at the top of the screen stays where it is, and nothing is empty.
 */
import { afterAll, expect, test } from "bun:test";
import { anyChat, type ChatRow } from "./anyChat";
import { screen } from "./fakeViews";
import { openPage, wholeList } from "./wholeList";

const page = openPage();
afterAll(page.close);

/** A chat opened somewhere in its middle. */
async function chatOf(seed: number) {
  const { some, chance, rows, heightOf, grows } = anyChat(seed);
  let data = rows(some(20, 90));
  let foot = 170;
  screen.height = chance(0.5) ? 874 : 1_180;
  const opensAt = some(3, data.length - 3);
  const ref: { current: { noteFoot(): void } | null } = { current: null };
  const list = await wholeList(
    { header: some(80, 1_300), foot, heightOf },
    {
      ref,
      data,
      getItemType: ({ kind }: ChatRow) => kind,
      initialScrollIndex: opensAt,
      initialScrollIndexParams: { viewOffset: some(0, heightOf(data[opensAt]?.key ?? "") - 1) },
      maintainVisibleContentPosition: { startRenderingFromBottom: true },
      footHeight: () => foot,
    },
  );
  const footIs = (height: number) => {
    foot = height;
    screen.foot = height;
    ref.current?.noteFoot();
  };
  let drawings = 0;
  const drawn = () => list.draw({ data, extraData: ++drawings });

  /** One of the things that may happen; null where it cannot now. What of the screen has to stay is what it returns. */
  const happens = async (seen: readonly { key: string; top: number }[]) => {
    const [first, second] = seen;
    const at = data.findIndex(({ key }) => key === first?.key);
    if (first === undefined || at < 0) return null;
    const above = list
      .views()
      .filter(({ key, top }) => top + heightOf(key) < 1)
      .map(({ key }) => key);
    switch (some(0, 11)) {
      case 0:
        data = [...data, ...rows(some(1, 4))];
        return first;
      case 1:
        data = [...data.slice(0, -1), ...rows(1)];
        return first;
      case 2: {
        const { key } = seen[some(0, seen.length - 1)] ?? first;
        const by = some(-200, 400);
        // (What shows of the first one ends where it did: only a row that ends on the screen gets shorter.)
        if (key === first.key && first.top + heightOf(key) + by < 3) return null;
        grows(key, by);
        return first;
      }
      case 3: {
        const key = above[some(0, above.length - 1)];
        if (key === undefined) return null;
        grows(key, some(-300, 900));
        return first;
      }
      case 4: {
        if (at < 2) return null;
        const from = some(0, at - 1);
        data = [...data.slice(0, from), ...rows(some(0, 1)), ...data.slice(some(from, at - 1) + 1)];
        return first;
      }
      case 5: {
        const where = some(0, at);
        data = [...data.slice(0, where), ...rows(1), ...data.slice(where)];
        return first;
      }
      case 6:
        data = [...rows(some(1, 40)), ...data];
        return first;
      case 7:
        screen.header = some(80, 1_300);
        data = [...rows(some(0, 30)), ...data];
        return first;
      case 8:
        footIs(some(100, 260));
        data = [...rows(some(0, 20)), ...data, ...rows(some(0, 3))];
        return first;
      case 9:
        if (second === undefined) return null;
        data = [...data.slice(0, at), ...rows(some(0, 1)), ...data.slice(at + 1)];
        return second;
      case 10:
        await list.drawInVain({ data: [...data, ...rows(2)] });
        return first;
      default:
        footIs(some(100, 260));
        await list.tell();
        return first;
    }
  };

  return {
    list,
    some,
    /** The rows on the screen; null where the first of them shows by less than a point or two, or an end is near. */
    seen() {
      const views = list.views().map(({ key, top }) => ({ key, top, end: top + heightOf(key) }));
      if (views.some(({ end }) => end > 0 && end < 3)) return null;
      const end = screen.header + screen.rows + screen.foot - screen.height;
      if (screen.offset < 1 || screen.offset > end - 1) return null;
      return views
        .filter((view) => view.end > 0 && view.top < screen.height)
        .sort((one, other) => one.top - other.top);
    },
    async step(seen: readonly { key: string; top: number }[]) {
      const place = list.place();
      const stays = await happens(seen);
      if (stays === null) return null;
      await drawn();
      if (chance(0.4)) await list.tell(place);
      await list.wait(some(0, 1) * 400 + 100);
      return stays;
    },
  };
}

/** `CHATS=2000` tries that many. */
const CHATS = Number(process.env.CHATS ?? 25);
/**
 * Chats that went wrong once. 164, 229, 337: the room under the messages gets another height, iOS tells late of where the
 * chat was before, and messages land above as that room changes again.
 */
const PICKED = [164, 229, 337];

test("what is read stays where it is, whatever happens to the chat around it", async () => {
  let looked = 0;
  for (const seed of new Set([...PICKED, ...Array.from({ length: CHATS }, (_, at) => at + 1)])) {
    const { list, seen, some, step } = await chatOf(seed);
    for (let steps = 14; steps > 0; steps--) {
      const before = seen();
      if (before === null) {
        await list.scroll(Math.max(0, screen.offset + some(-900, 900)));
        continue;
      }
      const stays = await step(before);
      if (stays === null || seen() === null) continue;
      const now = list.views().find(({ key }) => key === stays.key);
      expect({
        seed,
        steps,
        off: Math.round((now?.top ?? Number.NaN) - stays.top) + 0,
        empty: list.empty() > 1,
      }).toEqual({ seed, steps, off: 0, empty: false });
      looked++;
    }
    await list.close();
  }
  expect(looked).toBeGreaterThan(7 * CHATS);
  // (React goes once round the event loop for each picture, 350 times in a chat. Now and then a round takes a computer a
  // millisecond or two, and a chat a second.)
}, 120_000);
