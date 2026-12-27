import { expect, test } from "vitest";
import { type Find, Finds } from "./misfitsTold";

function device(today = { day: "2026-12-28" }) {
  let kept: string | null = null;
  return {
    today,
    finds: () =>
      new Finds<Find>(
        {
          read: () => kept,
          write: (told) => {
            kept = told;
          },
        },
        () => today.day,
      ),
  };
}
const cut = (place: string, px = 12): Find => ({ kind: "cut", place, px });

test("what does not fit is told once it still stands at a second look, and once a day", () => {
  const { finds, today } = device();
  const page = finds();
  expect(page.seen([cut("list › row"), cut("menu")])).toBeNull();
  expect(page.wantsSecond).toBe(true);
  // The menu moved meanwhile, as something does that slides in; another came only now.
  expect(page.seen([cut("list › row"), cut("menu", 40), cut("bar")])).toEqual([cut("list › row")]);
  expect(page.wantsSecond).toBe(false);
  expect(page.seen([cut("list › row")])).toEqual([]);
  // Opened again the same day, and the next.
  const again = finds();
  expect(again.seen([cut("list › row", 13)])).toEqual([]);
  today.day = "2026-12-29";
  expect(again.seen([cut("list › row")])).toBeNull();
  expect(again.seen([cut("list › row")])).toEqual([cut("list › row")]);
});

test("a screen that changed between the two looks tells nothing, and one all wrong only so much", () => {
  const page = device().finds();
  expect(page.seen([cut("row")])).toBeNull();
  page.forget();
  expect(page.seen([cut("row")])).toBeNull();
  const all = Array.from({ length: 60 }, (_, at) => cut(`row ${at}`));
  expect(page.seen(all)).toEqual([]);
  expect(page.seen(all)).toBeNull();
  expect(page.seen(all)).toHaveLength(40);
  expect(page.seen(all)).toBeNull();
  expect(page.seen(all)).toEqual([]);
});
