/** What the pills above the message box say in the room they have: each count whole, words as far as they go. */
import { expect, test } from "bun:test";
import { type PillsSaid, pillsForm } from "../src/pillWords";

/** The row on an iPhone 402 pt wide, and on the narrowest there is. */
const ROOM = 366;
const NARROW = 284;

const paused = { clock: "until 10:11 PM", waits: null };
const agents = { whole: "368 subagents", count: "368" };

const asks = { whole: "12 questions", count: "12" };

const said = (over: Partial<PillsSaid> = {}): PillsSaid => ({
  asks: null,
  pause: paused,
  todos: { count: "0/24", task: null },
  agents,
  ...over,
});

test("two pills say everything", () => {
  const todos = { count: "3/24", task: "Mend what the log of the night shows" };
  expect(pillsForm(said({ pause: null, todos }), ROOM, 1)).toEqual({
    paused: true,
    waits: true,
    task: true,
    subagents: true,
    questions: true,
    wraps: false,
  });
});

test("three pills: the word for the subagents goes, no count does", () => {
  const form = pillsForm(said(), ROOM, 1);
  expect(form).toMatchObject({ subagents: false, paused: true, wraps: false });
});

test("then Paused beside its sign, then how many messages wait, then the task in hand", () => {
  const todos = { count: "0/24", task: "Read the log" };
  const pause = { ...paused, waits: "· 3 wait" };
  const form = (room: number) => pillsForm(said({ pause, todos }), room, 1);
  expect(form(500)).toMatchObject({ subagents: false, paused: true, waits: true, task: true });
  expect(form(440)).toMatchObject({ paused: false, waits: true, task: true });
  expect(form(ROOM)).toMatchObject({ paused: false, waits: false, task: true });
  expect(form(320)).toMatchObject({ waits: false, task: false, wraps: false });
});

test("the questions stand beside everything else as their number, and with their word where there is room", () => {
  expect(pillsForm(said({ asks }), ROOM, 1)).toMatchObject({ questions: false, wraps: false });
  const alone = said({ asks, pause: null, todos: null });
  expect(pillsForm(alone, ROOM, 1)).toMatchObject({ questions: true, subagents: true });
  expect(pillsForm(alone, 210, 1)).toMatchObject({ questions: true, subagents: false });
});

test("a row too narrow for the counts alone takes a second line", () => {
  expect(pillsForm(said(), NARROW, 1)).toMatchObject({ paused: false, wraps: false });
  expect(pillsForm(said(), NARROW, 1.6)).toMatchObject({ wraps: true });
});
