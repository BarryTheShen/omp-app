/**
 * A chat's first picture in the whole list: its text is there, where the chat was left or at its end, and stays there as the
 * rows out of sight are drawn. iOS does what it is asked a picture after the rows have come.
 */
import { afterAll, expect, test } from "bun:test";
import { anyChat, type ChatRow } from "./anyChat";
import { screen } from "./fakeViews";
import { openPage, type Row, wholeList } from "./wholeList";

const page = openPage();
afterAll(page.close);

const FOOT = 170;

/** Opens a chat, and says how far off its place each picture of the first half second had it (null: nothing seen). */
async function opened(seed: number, at: "a place" | "the end") {
  const { some, chance, rows, heightOf } = anyChat(seed);
  const data = rows(some(1, 90));
  const index = at === "the end" ? data.length - 1 : some(0, data.length - 1);
  const { key } = data[index] as ChatRow;
  const header = some(80, 1_300);
  // In the room over the first row, or somewhere in a row (one that ends within a point of the screen's top is not drawn).
  const into = index === 0 && chance(0.5) ? -some(0, header) : some(0, heightOf(key) - 2);
  // Some are read only once the list is on the screen.
  const read = chance(0.3) ? some(0, 20) * 16 : null;
  const list = await wholeList(
    { header, foot: FOOT, heightOf, late: true },
    {
      data: read === null ? data : [],
      getItemType: (row: Row) => (row as ChatRow).kind,
      initialScrollIndex: read === null ? index : -1,
      initialScrollIndexParams: at === "the end" ? { toEnd: true } : { viewOffset: into },
      maintainVisibleContentPosition: { startRenderingFromBottom: true },
      footHeight: () => FOOT,
    },
    read ?? 0,
  );
  if (read !== null) await list.draw({ data, initialScrollIndex: index });
  const off = () => {
    if (!screen.shown || list.empty() > 1) return null;
    const { y, content } = list.place();
    const toEnd = Math.round(Math.max(0, content - screen.height) - y);
    const top = list.views().find((view) => view.key === key)?.top ?? Number.NaN;
    // Past the end nothing goes: a place too near to it stands lower.
    return at === "the end" || (toEnd === 0 && top > -into) ? toEnd : Math.round(top + into);
  };
  const pictures = [off()];
  await list.wait(500, () => pictures.push(off()));
  await list.close();
  return pictures;
}

test("a chat stands where it was left from its first picture on", async () => {
  for (let seed = 1; seed <= 100; seed++) {
    expect({ seed, off: new Set(await opened(seed, "a place")) }).toEqual({
      seed,
      off: new Set([0]),
    });
  }
});

test("a chat stands at its end from its first picture on", async () => {
  for (let seed = 1; seed <= 100; seed++) {
    expect({ seed, off: new Set(await opened(seed, "the end")) }).toEqual({
      seed,
      off: new Set([0]),
    });
  }
});
