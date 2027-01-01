/** Pointers in the phone's boxes stay one piece: edits read their caret from the texts, as React Native gives none. */
import { describe, expect, test } from "bun:test";
import { keptEdit, snappedSelection } from "../src/wholePointers";

const marker = "[Image #1, 942x2049]";
const text = `${marker} happened again`;

describe("pointers in the phone's boxes", () => {
  test("typing inside a picture's marker goes after it, and the marker stays whole", () => {
    const after = `${marker.slice(0, 13)}x${marker.slice(13)} happened again`;
    expect(keptEdit(text, after, [])).toEqual({
      text: `${marker}x happened again`,
      caret: marker.length + 1,
    });
  });

  test("a Backspace at a marker's end takes the whole marker", () => {
    const after = `${marker.slice(0, -1)} happened again`;
    expect(keptEdit(text, after, [])?.text).toBe(" happened again");
  });

  test("one cut with its space takes nothing of what stands in front of it, though that ends the same", () => {
    const edited = (before: string, after: string, known: string[] = []) =>
      keptEdit(before, after, known)?.text ?? after;
    expect(edited("the menu @Birthday menu ", "the menu ", ["@Birthday menu"])).toBe("the menu ");
    const second = marker.replace("#1", "#2");
    expect(edited(`${marker} ${second} `, `${marker} `)).toBe(`${marker} `);
  });

  test("an edit away from any pointer is left as it is", () => {
    expect(keptEdit(text, `${text}!`, [])).toBeNull();
  });

  test("a caret put inside a marker goes to its nearer edge, and an arrow from before it steps over it", () => {
    expect(snappedSelection(3, 3, text, [], null)).toEqual({ start: 0, end: 0 });
    expect(snappedSelection(15, 15, text, [], null)).toEqual({
      start: marker.length,
      end: marker.length,
    });
    expect(snappedSelection(1, 1, text, [], 0)).toEqual({
      start: marker.length,
      end: marker.length,
    });
  });

  test("a mention the box put in is one piece too", () => {
    const words = "see @Birthday menu now";
    const after = "see @Birthday men now";
    expect(keptEdit(words, after, ["@Birthday menu"])?.text).toBe("see  now");
  });
});
