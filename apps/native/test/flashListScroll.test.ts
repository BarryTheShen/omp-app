/**
 * The whole list as the reader goes through rows it never drew (`patches/@shopify%2Fflash-list`). Each is taken to be as
 * high as its kind is on average until it is drawn, and what is read moves by the difference unless the list goes along: on
 * film the text leapt by 1,929 pt under a finger that had gone 60. Chats by chance, from numbers that are the same each time.
 */
import { afterAll, expect, test } from "bun:test";
import { screen } from "./fakeViews";
import { openPage, type Row, wholeList } from "./wholeList";

const page = openPage();
afterAll(page.close);

/** The room over the first row while there are older messages, and the chat's beginning once there are none. */
const ROOM = 994;
const BEGINNING = 158;
const FOOT = 160;

/** Numbers from 0 to 1 that look like chance. */
function chance(seed: number): () => number {
  let state = seed * 7_919 + 13;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A chat opened somewhere in it, some of its older rows still to come, and a finger that goes through it. */
async function read(seed: number): Promise<string[]> {
  const next = chance(seed);
  const upTo = (most: number) => Math.floor(next() * most);
  // Lines and short answers, and now and then one of many screens.
  const heights = Array.from({ length: 20 + upTo(60) }, () =>
    next() < 0.08 ? 2_000 + upTo(10_000) : 30 + upTo(next() * 500),
  );
  const heightOf = (key: string) => heights[Number(key.slice(1))] ?? 0;
  const all: readonly Row[] = heights.map((_, at) => ({ key: `r${at}` }));
  const landing = next() < 0.5;
  let first = landing ? upTo(all.length * 0.7) : 0;
  const at = first + upTo(all.length - first);
  const into = upTo(Math.min(heights[at] ?? 0, 400));
  const list = await wholeList(
    { header: first > 0 ? ROOM : BEGINNING, foot: FOOT, heightOf },
    {
      data: all.slice(first),
      initialScrollIndex: at - first,
      initialScrollIndexParams: { viewOffset: into },
      maintainVisibleContentPosition: { startRenderingFromBottom: true },
      ...(next() < 0.5 && {
        getItemType: ({ key }: Row) => (heightOf(key) < 120 ? "line" : "text"),
      }),
    },
  );
  const wrong: string[] = [];
  const furthest = () => list.place().content - screen.height;
  const opened = list.onScreen().find(({ key }) => key === `r${at}`)?.top;
  if (Math.abs((opened ?? Number.NaN) + into) > 1 || opened === undefined)
    if (Math.abs(screen.offset - furthest()) > 1) wrong.push(`opens at ${opened}, not at ${-into}`);

  const step = [5, 20, 60, 150, 400][upTo(5)] ?? 0;
  const by = next() < 0.2 ? step : -step;
  for (let turn = 0; turn < 40 && wrong.length === 0; turn++) {
    const before = new Map(list.onScreen().map(({ key, top }) => [key, top]));
    let moved = 0;
    /** The finger goes on, to the list's top at most; where the scroll view is by then, with this much in it. */
    const pull = (from: number, content: number) => {
      const top = Math.max(0, from - screen.offset);
      const y = Math.max(top, Math.min(content - screen.height, from + by));
      screen.offset += y - from;
      moved += y - from;
      return { y, content };
    };
    const look = (when: string) => {
      const leaps = list
        .onScreen()
        .flatMap(({ key, top }) => {
          const was = before.get(key);
          return was === undefined ? [] : [Math.round(top - was + moved)];
        })
        .filter((leap) => Math.abs(leap) > 1);
      const stay = [...before.keys()].filter((key) =>
        list.onScreen().some((row) => row.key === key),
      ).length;
      if (list.empty() > 1) wrong.push(`${when}, turn ${turn}: ${list.empty()} pt empty`);
      // (At its very top the list stands even where less landed than the room over the rows had been.)
      if (screen.offset > 0 && stay > 0 && leaps.length === stay)
        wrong.push(`${when}, turn ${turn}: leapt by ${leaps[0]} pt`);
      if (screen.offset < 0) wrong.push(`${when}, turn ${turn}: ${-screen.offset} pt over its top`);
    };
    const stood = list.place();
    const there = pull(stood.y, stood.content);
    if (there.y === stood.y) break;
    await list.tell(there);
    look("scrolled");
    // The finger went on before what the list did was on the screen: that is told of the place from before.
    const late = next() < 0.7;
    if (first > 0 && next() < 0.15) {
      const place = list.place();
      first = Math.max(0, first - 5 - upTo(30));
      if (first === 0) screen.header = BEGINNING;
      await list.draw({ data: all.slice(first) });
      look("older rows landed");
      if (late) await list.tell(pull(place.y, place.content));
    } else if (late && screen.offset !== there.y) await list.tell(pull(there.y, there.content));
    look("told late");
    await list.wait(next() < 0.1 ? 300 : 16);
    look("a moment later");
  }
  await list.close();
  return wrong;
}

test("the text stays under the finger, and is all there, whatever the rows above turn out to be", async () => {
  const wrong: string[] = [];
  for (let seed = 1; seed <= 24; seed++)
    for (const what of await read(seed)) wrong.push(`chat ${seed}: ${what}`);
  expect(wrong).toEqual([]);
}, 60_000);
