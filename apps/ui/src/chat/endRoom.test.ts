import { describe, expect, test } from "vitest";
import { EndRoom } from "./endRoom";

const VIEW = 800;

/** A chat's rows by name and height, followed to its end in a view of `VIEW` px. */
class Chat {
  readonly room = new EndRoom();
  #heights: Readonly<Record<string, number>> = {};
  #top = 0;

  #layout(heights: Readonly<Record<string, number>>) {
    let start = 0;
    const rows = Object.entries(heights).map(([key, height]) => {
      const row = { key, start };
      start += height;
      return row;
    });
    const end = start;
    return { rows, end, startOf: (key: unknown) => rows.find((row) => row.key === key)?.start };
  }

  /** Draws `heights`; how far the named row went on the screen, down positive. */
  draw(heights: Readonly<Record<string, number>>, watched: string, view = VIEW): number {
    const before = (this.#layout(this.#heights).startOf(watched) ?? 0) - this.#top;
    const { rows, end, startOf } = this.#layout(heights);
    const room = this.room.roomFor(end, startOf);
    const top = Math.max(0, end + room - view);
    this.room.drawn({ room, end, top, view, rows });
    this.#heights = heights;
    this.#top = top;
    return (startOf(watched) ?? 0) - top - before;
  }

  /** The room now, drawn or not. */
  get left(): number {
    const { end, startOf } = this.#layout(this.#heights);
    return this.room.roomFor(end, startOf);
  }
}

describe("the room under a chat's end", () => {
  test("a line never goes down as the end gets shorter, and what it lost is filled by what comes next", () => {
    const chat = new Chat();
    chat.draw({ question: 100, reply: 900 }, "reply");
    // A command opens its output, and shuts it as it ends.
    expect(chat.draw({ question: 100, reply: 900, call: 250 }, "reply")).toBe(-250);
    expect(chat.draw({ question: 100, reply: 900, call: 110 }, "reply")).toBe(0);
    expect(chat.left).toBe(140);
    // The next row fills the room before it moves anything.
    expect(chat.draw({ question: 100, reply: 900, call: 110, thinking: 40 }, "reply")).toBe(0);
    expect(chat.left).toBe(100);
    expect(chat.draw({ question: 100, reply: 900, call: 110, next: 170 }, "reply")).toBe(-30);
    expect(chat.left).toBe(0);
  });

  test("is none for a figure drawn lower over the line that is read, in a row that starts over the view", () => {
    const chat = new Chat();
    chat.draw({ question: 100, reply: 2_000 }, "reply");
    // 260 px less over what is read, all of which goes up by as much in its row.
    chat.room.moved("reply", -260);
    expect(chat.draw({ question: 100, reply: 1_740 }, "reply")).toBe(260);
    expect(chat.left).toBe(0);
    // What the row loses under the line is kept as ever.
    expect(chat.draw({ question: 100, reply: 1_700 }, "reply")).toBe(0);
    expect(chat.left).toBe(40);
  });

  test("goes by another row in view when the first one is gone", () => {
    const chat = new Chat();
    chat.draw({ long: 1_000, call: 300, note: 200, working: 40 }, "note");
    // The call moves into a group: another row, half as high.
    expect(chat.draw({ long: 1_000, group: 150, note: 200, working: 40 }, "note")).toBe(0);
    expect(chat.left).toBe(0);
    expect(chat.draw({ long: 1_000, group: 150, note: 200 }, "note")).toBe(0);
    expect(chat.left).toBe(40);
  });

  test("is at most half the view: a long card shut takes the lines down by the rest", () => {
    const chat = new Chat();
    chat.draw({ question: 100, card: 1_000 }, "card");
    expect(chat.draw({ question: 100, card: 1_000, output: 700 }, "card")).toBe(-700);
    expect(chat.draw({ question: 100, card: 1_000, output: 100 }, "card")).toBe(200);
    expect(chat.left).toBe(VIEW / 2);
  });

  test("gives way first when the view gets shorter, as the message box grows", () => {
    const chat = new Chat();
    chat.draw({ reply: 900, working: 60 }, "reply");
    chat.draw({ reply: 900 }, "reply");
    expect(chat.left).toBe(60);
    expect(chat.room.give(20)).toBe(true);
    expect(chat.draw({ reply: 900 }, "reply", VIEW - 20)).toBe(0);
    expect(chat.left).toBe(40);
    expect(chat.room.give(70)).toBe(true);
    expect(chat.draw({ reply: 900 }, "reply", VIEW - 90)).toBe(-30);
    expect(chat.room.give(10)).toBe(false);
  });

  test("is none for a view on its way to the end, whatever grows or shrinks there meanwhile", () => {
    const room = new EndRoom();
    // Jump to latest was pressed far up: the rows drawn are still those of there.
    const rows = [
      { key: "old", start: 1_000 },
      { key: "older", start: 1_500 },
    ];
    room.drawn({ room: 0, end: 9_000, top: 900, view: VIEW, rows });
    expect(room.roomFor(8_600, (key) => rows.find((row) => row.key === key)?.start)).toBe(0);
  });

  test("starts anew at another width, which wraps every row again", () => {
    const chat = new Chat();
    chat.draw({ reply: 900, working: 60 }, "reply");
    chat.draw({ reply: 900 }, "reply");
    expect(chat.left).toBe(60);
    chat.room.clear();
    chat.draw({ reply: 700 }, "reply");
    expect(chat.left).toBe(0);
  });

  test("goes once a reader further up no longer sees it", () => {
    const room = new EndRoom();
    const rows = [{ key: "reply", start: 0 }];
    const startOf = () => 0;
    room.drawn({ room: 0, end: 960, top: 160, view: VIEW, rows });
    expect(room.roomFor(900, startOf)).toBe(60);
    room.drawn({ room: 60, end: 900, top: 130, view: VIEW, rows });
    expect(room.roomFor(900, startOf)).toBe(30);
    room.drawn({ room: 30, end: 900, top: 0, view: VIEW, rows });
    expect(room.roomFor(900, startOf)).toBe(0);
  });

  test("keeps the lines of a reader a little above the end, however much the end loses", () => {
    const room = new EndRoom();
    const rows = [
      { key: "reply", start: 400 },
      { key: "call", start: 900 },
    ];
    const startOf = (key: unknown) => rows.find((row) => row.key === key)?.start;
    // 40 px up from an end at 1,300.
    room.drawn({ room: 0, end: 1_300, top: 460, view: VIEW, rows });
    // The command's output opens under what they see, and shuts again: the chat ends at their foot, not above it.
    expect(room.roomFor(1_500, startOf)).toBe(0);
    expect(room.roomFor(1_100, startOf)).toBe(160);
  });
});
