/** The end of a chat's list while omp works (`endSpace.ts`): its lines go up as new ones come in, and never down. */
import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { EndSpace } from "../src/endSpace";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

/** The list's own height, the message box over its foot included. */
const LIST = 700;

/** A row of the list; `guessed`: it was not drawn yet, so its height is the list's guess. */
interface Row {
  readonly key: string;
  readonly height: number;
  readonly guessed?: true;
}

/** A chat's list that stands at its end: rows of the given heights, a message box over its foot. */
function chat(box = 96) {
  const state = { rows: [] as readonly Row[], first: 0, following: true, atEnd: true, free: true };
  const told: number[] = [];
  const top = (at: number) => state.rows.slice(0, at).reduce((sum, row) => sum + row.height, 0);
  const all = () => top(state.rows.length);
  const space = new EndSpace(
    {
      rows: () => state.rows,
      layout: (at) => {
        const row = state.rows[at];
        return row && { y: top(at), height: row.height, isHeightMeasured: row.guessed !== true };
      },
      first: () => state.first,
      height: () => LIST,
      following: () => state.following,
      atEnd: () => state.atEnd,
      free: () => state.free,
    },
    box,
    (px) => told.push(px),
  );
  /** The room the foot has over the box's own. */
  const room = (over = box) => space.foot() - over - 12;
  /** Where a row stands on the screen of a list brought to its end. */
  const stands = (key: string) => {
    const at = state.rows.findIndex((row) => row.key === key);
    return LIST - space.foot() - (all() - top(at));
  };
  /** Lays the rows out and hands them to the screen; how far the row `key` went, down positive. */
  const draw = async (rows: Readonly<Record<string, number>>, key: string) => {
    const before = stands(key);
    state.rows = Object.entries(rows).map(([name, height]) => ({ key: name, height }));
    space.laidOut();
    await Promise.resolve();
    return stands(key) - before;
  };
  const at = (y: number) => ({
    contentOffset: { y },
    contentSize: { height: all() + space.foot() },
    layoutMeasurement: { height: LIST },
  });
  /** What was told, once a picture may have been taken of it. */
  const seen = () => {
    jest.advanceTimersByTime(20);
    return told;
  };
  return { state, space, seen, room, stands, draw, at };
}

test("a line stays where it is as the end loses a row, and goes up once the next ones filled the room", async () => {
  const { room, draw } = chat();
  await draw({ question: 60, reply: 900 }, "reply");
  expect(await draw({ question: 60, reply: 900, working: 38 }, "reply")).toBe(-38);
  expect(await draw({ question: 60, reply: 900 }, "reply")).toBe(0);
  expect(room()).toBe(38);
  expect(await draw({ question: 60, reply: 900, call: 36 }, "reply")).toBe(0);
  expect(room()).toBe(2);
  expect(await draw({ question: 60, reply: 900, call: 36, next: 50 }, "reply")).toBe(-48);
});

test("a row that showed and went before the list told that it had gone to its end is made up for, too", async () => {
  const { state, room, draw } = chat();
  await draw({ question: 60, reply: 900, working: 38 }, "reply");
  // omp's next message begins: the list has the new height at once, and says where it stands only after the row is gone.
  expect(await draw({ question: 60, reply: 900, next: 50 }, "reply")).toBe(-12);
  state.atEnd = false;
  expect(await draw({ question: 60, reply: 900, next: 38 }, "reply")).toBe(0);
  expect(room()).toBe(12);
  expect(await draw({ question: 60, reply: 900, next: 63 }, "reply")).toBe(-13);
  expect(await draw({ question: 60, reply: 900, next: 40 }, "reply")).toBe(0);
});

test("a list on its way to the end from far up has shown none of it", async () => {
  const { state, room, draw } = chat();
  state.atEnd = false;
  await draw({ question: 60, reply: 900, working: 38 }, "reply");
  await draw({ question: 60, reply: 900 }, "reply");
  expect(room()).toBe(0);
});

test("a finger on the list as the row goes: nothing is made up for", async () => {
  const { state, room, draw } = chat();
  await draw({ question: 60, reply: 900, working: 38 }, "reply");
  state.free = false;
  await draw({ question: 60, reply: 900 }, "reply");
  expect(room()).toBe(0);
});

test("rows that came and went before they showed count for nothing", async () => {
  const { state, space, room, draw, stands } = chat();
  await draw({ reply: 900 }, "reply");
  const before = stands("reply");
  state.rows = [...state.rows, { key: "working", height: 38 }];
  space.laidOut();
  state.rows = state.rows.slice(0, 1);
  space.laidOut();
  expect(stands("reply")).toBe(before);
  expect(room()).toBe(0);
});

test("a chat just opened stands on its message box, however high its other rows were guessed", async () => {
  const { state, space, room, stands, draw } = chat();
  // The list draws its last row, and those over it once that one shows.
  state.rows = [
    { key: "question", height: 200, guessed: true },
    { key: "reply", height: 200, guessed: true },
    { key: "answer", height: 120 },
  ];
  space.laidOut();
  await Promise.resolve();
  const before = stands("answer");
  await draw({ question: 60, reply: 90, answer: 120 }, "answer");
  expect(room()).toBe(0);
  expect(stands("answer")).toBe(before);
  // From here on what the end loses is kept.
  await draw({ question: 60, reply: 90, answer: 80 }, "answer");
  expect(room()).toBe(40);
});

test("a reader back at the end by hand: what it loses next takes no line down", async () => {
  const { state, space, room, draw } = chat();
  await draw({ question: 60, reply: 900 }, "reply");
  // Rows land below while they read further up, and they come down to the last of them.
  state.following = false;
  await draw({ question: 60, reply: 900, next: 500, working: 38 }, "next");
  state.following = true;
  space.rests(0);
  expect(await draw({ question: 60, reply: 900, next: 500 }, "next")).toBe(0);
  expect(room()).toBe(38);
});

test("a sent message empties its box without taking the lines down with it", async () => {
  const { space, room, draw, stands } = chat(160);
  await draw({ reply: 900 }, "reply");
  space.sent();
  await draw({ reply: 900, question: 90 }, "reply");
  const before = stands("reply");
  space.box(96);
  expect(stands("reply")).toBe(before);
  expect(room(96)).toBe(64);
  // A box that grows again takes that room first.
  jest.advanceTimersByTime(2_000);
  space.box(140);
  expect(stands("reply")).toBe(before);
  // Words taken out by hand give nothing back: the lines stand on the box.
  space.box(96);
  expect(stands("reply")).toBe(before + 44);
});

test("the chat ends no higher than what a reader a little above its end sees", async () => {
  const { state, space, room, draw } = chat();
  await draw({ reply: 900, call: 200 }, "reply");
  state.following = false;
  space.rests(50);
  expect(room()).toBe(0);
  // The command's output shuts: without the room the list would end 100 above their foot, and take the lines down.
  await draw({ reply: 900, call: 50 }, "reply");
  expect(room()).toBe(100);
  await draw({ reply: 900, call: 50, next: 300 }, "reply");
  expect(room()).toBe(0);
});

test("a reader further up keeps only the room they see, and another width starts anew", async () => {
  const { state, space, room, draw } = chat();
  await draw({ reply: 900, working: 38 }, "reply");
  await draw({ reply: 900 }, "reply");
  state.following = false;
  space.rests(10);
  expect(room()).toBe(28);
  space.laidOut();
  expect(room()).toBe(28);
  space.rests(400);
  expect(room()).toBe(0);
  state.following = true;
  await draw({ reply: 900, working: 38 }, "reply");
  await draw({ reply: 900 }, "reply");
  expect(room()).toBe(38);
  space.wraps();
  await draw({ reply: 700 }, "reply");
  expect(room()).toBe(0);
});

test("rows that get their height for another size of type after the app heard of it leave no room", async () => {
  const { space, room, draw } = chat();
  await draw({ reply: 2_000 }, "reply");
  space.wraps();
  // The list is laid out as it is, then as iOS has it with the new type, in more than one go.
  await draw({ reply: 2_000 }, "reply");
  await draw({ reply: 1_700 }, "reply");
  jest.advanceTimersByTime(300);
  await draw({ reply: 1_640 }, "reply");
  expect(room()).toBe(0);
  // From then on what the end loses stays as room again.
  jest.advanceTimersByTime(1_000);
  await draw({ reply: 1_640, working: 38 }, "reply");
  expect(await draw({ reply: 1_640 }, "reply")).toBe(0);
  expect(room()).toBe(38);
});

test("lines that go down by themselves are told, the reader's own scroll and the box are not", async () => {
  const { space, seen, draw, at } = chat();
  await draw({ question: 60, reply: 900 }, "reply");
  jest.advanceTimersByTime(5_000);
  space.scrolled(at(500), false);
  space.scrolled(at(540), false);
  expect(seen()).toEqual([]);
  space.scrolled(at(502), false);
  expect(seen()).toEqual([38]);
  space.scrolled(at(300), true);
  space.scrolled(at(280), false);
  expect(seen()).toEqual([38]);
  space.box(74);
  space.scrolled(at(258), false);
  expect(seen()).toEqual([38]);
});

test("lines that are back before a picture may have been taken are not told", async () => {
  const { state, space, seen, draw, at } = chat();
  state.first = 88;
  await draw({ question: 1100, reply: 120 }, "reply");
  jest.advanceTimersByTime(5_000);
  space.scrolled(at(716), false);
  // The chat's beginning is read: what stands over it is shorter. iOS goes back by that twice, and then to the end.
  state.first = 44;
  space.scrolled(at(628), false);
  space.scrolled(at(672), false);
  expect(seen()).toEqual([]);
  space.scrolled(at(628), false);
  expect(seen()).toEqual([44]);
});

test("rows further up that turn out shorter move the list's place and no line", async () => {
  const { space, seen, draw, at } = chat();
  // "Jump to latest" from far up: what lies between was reckoned, and is drawn 1,085 pt shorter.
  await draw({ above: 3000, reply: 900 }, "reply");
  space.scrolled(at(120), false);
  space.scrolled(at(3300), false);
  await draw({ above: 1915, reply: 900 }, "reply");
  space.scrolled(at(2215), false);
  expect(seen()).toEqual([]);
  // The list may say where it stands once more before it follows.
  await draw({ above: 1615, reply: 900 }, "reply");
  space.scrolled(at(2216), false);
  space.scrolled(at(1915), false);
  expect(seen()).toEqual([]);
  // What goes back further than the rows took less is a line that went down.
  await draw({ above: 1600, reply: 900 }, "reply");
  space.scrolled(at(1860), false);
  expect(seen()).toEqual([40]);
  // And one that goes back later has nothing to do with them.
  await draw({ above: 1500, reply: 900 }, "reply");
  space.scrolled(at(1860), false);
  jest.advanceTimersByTime(600);
  space.scrolled(at(1760), false);
  expect(seen()).toEqual([40, 100]);
});

test("a figure over the text that turns out lower moves the list's place and no line", async () => {
  const { space, seen, draw, at } = chat();
  await draw({ figure: 1500, reply: 300 }, "reply");
  space.scrolled(at(1200), false);
  space.scrolled(at(1208), false);
  space.grew(-80);
  await draw({ figure: 1420, reply: 300 }, "reply");
  space.scrolled(at(1128), false);
  expect(seen()).toEqual([]);
  // What goes back further than that is told.
  space.grew(-80);
  space.scrolled(at(1008), false);
  expect(seen()).toEqual([40]);
});

test("a reply that takes the room over a chat of a few lines moves the list's place and no line", async () => {
  const { state, space, seen, draw, at } = chat();
  state.first = 500;
  await draw({ question: 60, reply: 26 }, "question");
  jest.advanceTimersByTime(5_000);
  space.scrolled(at(222), false);
  // The reply's next line stands in the room under the one before: the rows begin 25 higher, and so does what shows.
  state.first = 475;
  await draw({ question: 60, reply: 51 }, "question");
  space.scrolled(at(197), false);
  expect(seen()).toEqual([]);
  // The list alone going back is lines going down.
  space.scrolled(at(172), false);
  expect(seen()).toEqual([25]);
});
