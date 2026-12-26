/** The room a figure takes in the chat's list while its views show one figure after another (`figureHeights`). */
import { expect, test } from "bun:test";
import "./fakeFiles";
import type { FigureReport } from "../src/figureHeights";

const { figureId, figureRoom, forgetReadHeights, hearFigure } = await import(
  "../src/figureHeights"
);

const figure = (body: string, closed = true) =>
  figureId({ kind: "figure", fence: { kind: "mermaid", body, closed } as never }, 370);
/** A view of the list, as it shows figures one after another. */
function view() {
  let told: FigureReport | null = null;
  return {
    hears: (shown: string, report: FigureReport) => {
      // It is on the screen before its page can speak.
      figureRoom(shown, told, false, 240);
      if (hearFigure(report, shown)) told = report;
    },
    room: (shown: string, streaming = false) => figureRoom(shown, told, streaming, 240),
  };
}

test("a view that showed another figure begins with this one's own height, not the other's", () => {
  const [tall, small] = [figure("tall"), figure("small")];
  const first = view();
  expect(first.room(tall)).toBe(240);
  first.hears(tall, { figure: tall, height: 610, drawn: true });
  expect(first.room(tall)).toBe(610);
  // Never drawn: the estimate. The other's last word, late, changes nothing.
  first.hears(small, { figure: tall, height: 600, drawn: true });
  expect(first.room(small)).toBe(240);
});

test("a figure scrolled in again has its true height at once, and keeps it while it is drawn again", () => {
  const again = figure("again");
  view().hears(again, { figure: again, height: 512, drawn: true });
  const next = view();
  expect(next.room(again)).toBe(512);
  next.hears(again, { figure: again, height: 240, drawn: false });
  expect(next.room(again)).toBe(512);
  next.hears(again, { figure: again, height: 530, drawn: true });
  expect(next.room(again)).toBe(530);
  // At another width it is another height.
  expect(figureId({ kind: "chart", key: "svg-1" } as never, 370)).not.toBe(
    figureId({ kind: "chart", key: "svg-1" } as never, 800),
  );
});

test("a widget's own page says nothing of a figure nobody saw, nor of a height none has", () => {
  const widget = figure("widget");
  const list = view();
  list.room(widget);
  list.hears(widget, { figure: figure("never shown"), height: 700, drawn: true });
  for (const height of [1e6, -5, Number.NaN, Number.POSITIVE_INFINITY])
    list.hears(widget, { figure: widget, height, drawn: true });
  expect(list.room(widget)).toBe(240);
  expect(view().room(figure("never shown"))).toBe(240);
});

test("a figure being written keeps its room as its source grows and as it ends", () => {
  const live = view();
  const [half, more] = [figure("gra", false), figure("graph TD", false)];
  live.hears(half, { figure: half, height: 300, drawn: false });
  expect(live.room(more, true)).toBe(300);
  expect(live.room(figure("graph TD; a"), true)).toBe(300);
});

test("a figure drawn once has its true height also after iOS ended the app", () => {
  const drawn = figure("drawn before");
  view().hears(drawn, { figure: drawn, height: 444, drawn: true });
  forgetReadHeights();
  expect(view().room(drawn)).toBe(444);
});
