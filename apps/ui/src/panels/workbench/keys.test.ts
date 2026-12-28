import type { KeyboardEvent } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { type KeyPress, listAction, onCtrlEnter, onEnter, pressOf, threadAction } from "./keys";

afterEach(() => vi.unstubAllGlobals());

const press = (key: string, more: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code: /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : key,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  typing: false,
  inSearch: false,
  ...more,
});

describe("Workbench's keys", () => {
  test("in the list: / searches, Alt+N opens a new thread, arrows and J/K move; typing keeps its letters", () => {
    expect(listAction(press("/"))).toBe("search");
    expect(listAction(press("j"))).toBe("next");
    expect(listAction(press("k"))).toBe("previous");
    expect(listAction(press("ArrowDown"))).toBe("next");
    // A Mac's Alt+N types "˜": the key's place still says N.
    expect(listAction(press("˜", { code: "KeyN", altKey: true }))).toBe("new");
    // In the thread message box at the list's foot, letters, slash and arrows stay the box's.
    for (const key of ["/", "j", "k", "ArrowDown", "ArrowUp"])
      expect(listAction(press(key, { typing: true }))).toBeNull();
    // From the search box, Down goes on into the list, and its letters are typed.
    expect(listAction(press("ArrowDown", { typing: true, inSearch: true }))).toBe("next");
    expect(listAction(press("j", { typing: true, inSearch: true }))).toBeNull();
    // Other modifiers are other keys.
    expect(listAction(press("ArrowDown", { ctrlKey: true }))).toBeNull();
    expect(listAction(press("n", { altKey: true, shiftKey: true }))).toBeNull();
  });

  test("in a thread: R goes to the reply box outside a text field, Alt+C closes or reopens anywhere", () => {
    expect(threadAction(press("r"))).toBe("reply");
    expect(threadAction(press("r", { typing: true }))).toBeNull();
    expect(threadAction(press("R", { shiftKey: true }))).toBeNull();
    expect(threadAction(press("ç", { code: "KeyC", altKey: true, typing: true }))).toBe("toggle");
  });

  test("a letter in a menu opened from a thread picks in that menu", () => {
    class Piece extends EventTarget {
      readonly dataset = {};
    }
    vi.stubGlobal("HTMLElement", Piece);
    for (const field of ["HTMLTextAreaElement", "HTMLInputElement"])
      vi.stubGlobal(field, class extends Piece {});
    const inThread = new Piece();
    const thread = { contains: (target: unknown) => target === inThread };
    const pressIn = (target: Piece): KeyPress =>
      pressOf({
        ...press("r"),
        target,
        currentTarget: thread,
      } as unknown as KeyboardEvent<HTMLElement>);
    expect(threadAction(pressIn(inThread))).toBe("reply");
    expect(threadAction(pressIn(new Piece()))).toBeNull();
  });
});

test("Ctrl+Enter in a new thread's title opens one thread: the form around it does not take the key again", () => {
  const press = {
    key: "Enter",
    ctrlKey: true,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    nativeEvent: { isComposing: false, keyCode: 13 },
  };
  const open = vi.fn();
  onEnter(open)(press as unknown as KeyboardEvent<HTMLElement>);
  onCtrlEnter(open)(press as unknown as KeyboardEvent<HTMLElement>);
  expect(open).toHaveBeenCalledTimes(1);
});
