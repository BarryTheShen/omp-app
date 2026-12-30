/**
 * The whole list (`patches/@shopify%2Fflash-list`) through whatever may happen to a chat at rest, by chance: rows come, go,
 * grow and take each other's place, on the screen and off it, the room over and under them changes, and iOS tells late of
 * where it was. What the reader has at the top of the screen stays where it is, and nothing is empty.
 */
import { afterAll, expect, test } from "bun:test";
import { screen } from "./fakeViews";
import { openPage, type Row, wholeList } from "./wholeList";

const page = openPage();
afterAll(page.close);

interface ChatRow extends Row {
  readonly kind: "message" | "answer" | "tools";
}

/** The same numbers for the same seed, from 0 to 1. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A chat opened somewhere in its middle, where most rows count as high as their kind mostly is. */
async function chatOf(seed: number) {
  const random = numbers(seed);
  /** From `least` to `most`, both included. */
  const some = (least: number, most: number) => least + Math.floor(random() * (most - least + 1));
  const chance = (share: number) => random() < share;
  const heights = new Map<string, number>();
  const heightOf = (key: string) => heights.get(key) ?? 0;
  const row = (): ChatRow => {
    const kind = (["message", "answer", "tools"] as const)[some(0, 2)] ?? "tools";
    const key = `${kind} ${heights.size}`;
    const long = kind !== "tools" && chance(0.3);
    heights.set(key, long ? some(500, 1_600) : some(40, kind === "tools" ? 60 : 160));
    return { key, kind };
  };
  const rows = (count: number) => Array.from({ length: count }, row);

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
  const grows = (key: string, by: number) => heights.set(key, Math.max(20, heightOf(key) + by));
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
        data = [...data.slice(0, -1), row()];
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
        data = [...data.slice(0, where), row(), ...data.slice(where)];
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

test("what is read stays where it is, whatever happens to the chat around it", async () => {
  let looked = 0;
  for (let seed = 1; seed <= 80; seed++) {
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
        top: Math.round(now?.top ?? Number.NaN),
        empty: list.empty() > 1,
      }).toEqual({ seed, steps, top: Math.round(stays.top), empty: false });
      looked++;
    }
    await list.close();
  }
  expect(looked).toBeGreaterThan(600);
});
