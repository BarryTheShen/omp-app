/** The window's columns by its width: the phone's under 700 pt, then the list, one to three chats and the side panel. */
import { describe, expect, test } from "bun:test";
import {
  besideTwoColumns,
  CHAT_MIN,
  chatWidths,
  columnsFor,
  draggedWidths,
  gutterOf,
  type LayoutAsk,
  madeRoom,
  titleRoom,
} from "../src/layout";

const ask = (width: number, extra: Partial<LayoutAsk> = {}): LayoutAsk => ({
  width,
  chats: 1,
  list: false,
  panel: false,
  newest: "list",
  panelWidth: 380,
  ...extra,
});

describe("the window's columns", () => {
  test("under 700 pt it is the phone's one screen, whatever is open", () => {
    for (const width of [320, 402, 507, 699, 699.5])
      expect(columnsFor(ask(width, { chats: 3, list: true, panel: true }))).toEqual({
        wide: false,
        list: 0,
        panel: 0,
        room: Math.floor(width),
        chats: 1,
      });
    expect(columnsFor(ask(700)).wide).toBe(true);
  });

  test("the list, the panel and the chats share the width exactly", () => {
    for (let width = 700; width <= 1400; width += 1)
      for (const chats of [1, 2, 3])
        for (const list of [true, false])
          for (const panel of [true, false])
            for (const newest of ["list", "panel"] as const)
              for (const panelWidth of [320, 380, 520]) {
                const got = columnsFor(ask(width, { chats, list, panel, newest, panelWidth }));
                expect(got.list + got.panel + got.room).toBe(width);
                expect(got.room).toBeGreaterThanOrEqual(got.chats * CHAT_MIN);
                expect(got.chats).toBeGreaterThanOrEqual(1);
                expect(got.chats).toBeLessThanOrEqual(chats);
                if (got.panel > 0) expect(got.panel).toBeGreaterThanOrEqual(320);
                expect(got.panel).toBeLessThanOrEqual(panelWidth);
              }
  });

  test("a 13-inch iPad on its side: list, chat and panel; the panel narrows for a second chat", () => {
    expect(columnsFor(ask(1376, { list: true, panel: true }))).toEqual({
      wide: true,
      list: 280,
      panel: 380,
      room: 716,
      chats: 1,
    });
    expect(columnsFor(ask(1376, { list: true, panel: true, chats: 2 }))).toEqual({
      wide: true,
      list: 280,
      panel: 376,
      room: 720,
      chats: 2,
    });
    expect(columnsFor(ask(1376, { list: true, chats: 3 })).chats).toBe(3);
  });

  test("where the list and the panel do not both fit beside a chat, the one opened last stays", () => {
    const upright = { list: true, panel: true };
    expect(columnsFor(ask(820, { ...upright, newest: "panel" }))).toMatchObject({
      list: 0,
      panel: 380,
    });
    expect(columnsFor(ask(820, { ...upright, newest: "list" }))).toMatchObject({
      list: 280,
      panel: 0,
    });
    expect(columnsFor(ask(960, upright))).toMatchObject({ list: 280, panel: 320, room: 360 });
  });

  test("a chat opened beside sends the list away first, then the panel, and only when it needs the room", () => {
    expect(madeRoom(ask(1376, { chats: 2, list: true }))).toEqual({ list: true, panel: false });
    expect(madeRoom(ask(820, { chats: 2, list: true }))).toEqual({ list: false, panel: false });
    expect(madeRoom(ask(820, { chats: 2, panel: true, newest: "panel" }))).toEqual({
      list: false,
      panel: false,
    });
    expect(madeRoom(ask(1210, { chats: 2, list: true, panel: true }))).toEqual({
      list: false,
      panel: true,
    });
    expect(madeRoom(ask(1376, { chats: 3, list: true, panel: true }))).toEqual({
      list: true,
      panel: false,
    });
    // Three never fit on this one: two show either way, and nothing is sent away for nothing.
    expect(madeRoom(ask(820, { chats: 3 }))).toEqual({ list: false, panel: false });
  });
});

describe("the chats' widths", () => {
  const sum = (widths: readonly number[]) => widths.reduce((all, width) => all + width, 0);

  test("each has its share, in whole points that fill the room", () => {
    expect(chatWidths(1097, [1, 1, 1])).toEqual([365, 365, 367]);
    expect(chatWidths(1000, [3, 2])).toEqual([600, 400]);
    expect(chatWidths(823, [1])).toEqual([823]);
  });

  test("none goes under the least a chat takes; the others give the room", () => {
    expect(chatWidths(800, [9, 1])).toEqual([440, 360]);
    expect(chatWidths(1200, [1, 10, 1])).toEqual([360, 480, 360]);
    for (let room = 1080; room < 1400; room += 7) {
      const widths = chatWidths(room, [5, 1, 2]);
      expect(sum(widths)).toBe(room);
      expect(Math.min(...widths)).toBeGreaterThanOrEqual(CHAT_MIN);
    }
  });

  test("a dragged line moves the two chats beside it and stops at the least width", () => {
    expect(draggedWidths([500, 500, 376], 0, 60)).toEqual([560, 440, 376]);
    expect(draggedWidths([500, 500, 376], 0, 900)).toEqual([640, 360, 376]);
    expect(draggedWidths([500, 500, 376], 1, -900)).toEqual([500, 360, 516]);
    expect(draggedWidths([500], 0, 50)).toEqual([500]);
  });

  test("rows and box keep the reading width in the middle of a wide chat", () => {
    expect(gutterOf(402)).toBe(0);
    expect(gutterOf(720)).toBe(0);
    expect(gutterOf(1096)).toBe(188);
  });
});

test("Settings has room for its two columns in every window with columns; what is beside it stays where it can", () => {
  const beside = (width: number, extra: Partial<LayoutAsk>) =>
    besideTwoColumns(columnsFor(ask(width, extra)));
  for (let width = 700; width <= 1400; width += 1)
    for (const list of [true, false])
      for (const panel of [true, false]) {
        const got = beside(width, { list, panel });
        expect(got.list + got.panel + got.room).toBe(width);
        expect(got.room).toBeGreaterThanOrEqual(640);
      }
  expect(beside(1376, { list: true, panel: true })).toMatchObject({ list: 280, panel: 380 });
  expect(beside(1032, { list: true, panel: true })).toMatchObject({ list: 280, panel: 0 });
  expect(beside(744, { list: true })).toMatchObject({ list: 0, room: 744 });
  expect(beside(600, { list: true })).toMatchObject({ wide: false, room: 600 });
});

test("a page's title has a phone's room at the least, and what a wider page has over that", () => {
  // It was cut at a phone's 240 points in the middle of a page of 900.
  expect([375, 402, 540, 900].map(titleRoom)).toEqual([240, 240, 378, 738]);
});
