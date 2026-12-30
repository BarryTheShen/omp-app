import { describe, expect, test } from "bun:test";
import { type Box, misfits, type Part, widthOf } from "../src/misfits";
import { type Made, partOf, placeOf } from "../src/screenParts";

const SCREEN = { width: 390, height: 844 };
type Style = Readonly<Record<string, unknown>>;
interface How {
  readonly style?: Style;
  /** Out of its place in the layout. */
  readonly moved?: boolean;
  readonly props?: Readonly<Record<string, unknown>>;
}
type At = readonly [x: number, y: number, width: number, height: number];

function part(kind: string, at: At, how: How, words: string, parts: readonly Part[]): Part {
  const [x, y, width, height] = at;
  const box: Box = { x, y, width, height };
  return {
    kind,
    props: how.props ?? {},
    style: how.style ?? {},
    box: () => box,
    moved: () => how.moved === true,
    parts: () => parts,
    words: () => words,
    place: () => String(how.props?.testID ?? kind),
  };
}
const view = (at: At, how: How, ...parts: Part[]): Part => part("View", at, how, "", parts);
const scroll = (at: At, how: How, ...parts: Part[]): Part => part("ScrollView", at, how, "", parts);
/** Words 14 points large, each line 20 high. */
const text = (words: string, at: At, how: How = {}): Part =>
  part(
    "Paragraph",
    at,
    { ...how, style: { fontSize: 14, lineHeight: 20, ...how.style } },
    words,
    [],
  );
const button = (at: At, how: How = {}, ...parts: Part[]): Part =>
  view(
    at,
    { ...how, props: { accessible: true, accessibilityRole: "button", ...how.props } },
    ...parts,
  );
const one = { props: { numberOfLines: 1 } };
/** A row a list put at its place, and a list 600 points high of such rows. */
const row = (at: At, how: Style = {}): Part =>
  view(at, {
    style: { position: "absolute", flexDirection: "column", left: at[0], top: at[1] - 100, ...how },
  });
const list = (...rows: Part[]): Part =>
  scroll([0, 100, 390, 600], {}, view([0, 100, 390, 2_000], {}, ...rows));

/** What a look tells of the screen, each text as wide as `whole` says (by the estimate where it says nothing). */
function look(parts: readonly Part[], whole: number | null = null, typeScale = 1): string[] {
  const root = view([0, 0, SCREEN.width, SCREEN.height], {}, ...parts);
  const steps = misfits(root, SCREEN, typeScale);
  for (;;) {
    const step = steps.next();
    if (step.done !== true) continue;
    const { found, suspects } = step.value;
    const judged = suspects.flatMap(({ words, judge }) => judge(whole ?? widthOf(words, 14)) ?? []);
    return [...found, ...judged].map(({ kind, px }) => `${kind} ${px}`);
  }
}

const LONG = "A thread with a very long name that says a lot";

describe("what does not fit on the phone's screen is found", () => {
  test.each<[string, Part, number | null, string]>([
    ["a count cut in its middle", text("12 of 368", [20, 20, 40, 20], one), 70, "cut 30"],
    ["a count on two lines", text("12 of 368", [20, 20, 40, 40]), null, "broken 20"],
    [
      "a word broken in its middle",
      text("Waiting on questions", [20, 20, 52, 80]),
      62,
      "broken 10",
    ],
    ["words in a narrow column", text(LONG, [20, 20, 70, 180]), null, "squeezed 70"],
    ["words past the screen's side", text(LONG, [120, 20, 330, 20]), 330, "cut 60"],
    [
      "words past the side of what holds them",
      view([20, 20, 100, 20], { style: { overflow: "hidden" } }, text(LONG, [20, 20, 300, 20])),
      300,
      "cut 200",
    ],
    [
      "a line cut through its middle",
      view([20, 20, 300, 12], { style: { overflow: "hidden" } }, text("Chats", [20, 20, 300, 20])),
      null,
      "cut 8",
    ],
    ["a button past the screen's side", button([360, 20, 60, 44]), null, "off 30"],
  ])("%s", (_, planted, whole, told) => {
    expect(look([planted], whole)).toEqual([told]);
  });

  test("a button half over another", () => {
    expect(look([button([20, 20, 100, 44]), button([90, 20, 100, 44])])).toEqual(["covered 30"]);
  });

  test("a list's rows over each other, once for the list, by the two that are so the most", () => {
    const rows = [row([0, 100, 390, 60]), row([0, 130, 390, 80]), row([0, 140, 390, 200])];
    expect(look([list(...rows)])).toEqual(["covered 70"]);
  });

  test("at a larger type, by the size it then has, and no further than a text lets it grow", () => {
    const count = (props: object) => text("12 of 368", [20, 20, 40, 60], { props: { ...props } });
    // One line, 60 points high at three times the size.
    expect(look([count({})], null, 3)).toEqual([]);
    expect(look([count({ maxFontSizeMultiplier: 1.5 })], null, 3)).toEqual(["broken 30"]);
    expect(look([count({ allowFontScaling: false })], null, 3)).toEqual(["broken 40"]);
  });
});

describe("what is meant to be so is not", () => {
  test.each<[string, Part, number | null]>([
    ["a title that ends in an ellipsis", text(LONG, [20, 20, 160, 20], one), 300],
    ["words that only seemed too long", text("Subagents", [20, 20, 68, 20], one), 67],
    ["a box wider than its words, past the side", text("Chats", [300, 20, 200, 20]), 40],
    [
      "a text folded after its third line",
      view(
        [20, 20, 300, 60],
        { style: { overflow: "hidden" } },
        text(`${LONG} ${LONG}`, [20, 20, 300, 100]),
      ),
      null,
    ],
    [
      "a row under the list's end",
      scroll([0, 100, 390, 200], {}, text("Chats", [20, 290, 300, 20])),
      null,
    ],
    [
      "buttons in a row that scrolls sideways",
      scroll(
        [0, 100, 390, 44],
        { props: { horizontal: true } },
        button([350, 100, 120, 44], {}, text("Subagents", [360, 110, 90, 20])),
      ),
      null,
    ],
    [
      "a menu that waits outside",
      view([-300, 0, 300, 844], { style: { position: "absolute" } }, button([-300, 0, 300, 44])),
      null,
    ],
    ["what shows nothing", view([0, 0, 0, 0], {}, text("12 of 368", [0, 0, 0, 0])), null],
    [
      "what no one is to see",
      view([0, 0, 20, 40], { style: { opacity: 0 } }, text("12 of 368", [0, 0, 20, 40])),
      null,
    ],
    [
      "words that shrink to fit",
      text("12 of 368", [20, 20, 40, 20], {
        props: { numberOfLines: 1, adjustsFontSizeToFit: true },
      }),
      70,
    ],
    ["a sign as high as the two lines beside it", text("✓", [20, 20, 13, 37]), 11],
    ["Chinese, broken anywhere", text("聊天的问题", [20, 20, 40, 60]), null],
    [
      "a heading with room over it",
      text("Images", [0, 20, 390, 44], {
        style: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 6 },
      }),
      null,
    ],
    ["a button of a panel on its way", button([360, 20, 60, 44], { moved: true }), null],
    ["words of a row pulled aside", text(LONG, [120, 20, 330, 20], { moved: true }), 330],
    ["what lies over a screen moved aside", button([338, 0, 390, 844]), null],
    [
      "a row with a button of its own",
      button([0, 20, 390, 44], {}, button([340, 20, 44, 44])),
      null,
    ],
    ["rows that follow each other", list(row([0, 100, 390, 60]), row([0, 160, 390, 60])), null],
    [
      "what flies over the rows, one piece over another",
      list(
        view([10, 100, 20, 20], { style: { position: "absolute", left: 0, top: 0 } }),
        view([15, 105, 20, 20], { style: { position: "absolute", left: 0, top: 0 } }),
      ),
      null,
    ],
    ["rows side by side", list(row([0, 100, 190, 60]), row([200, 100, 190, 60])), null],
    [
      "a row that is not shown, and one below the list's end",
      list(
        row([0, 100, 390, 60]),
        row([0, 100, 390, 60], { opacity: 0 }),
        row([0, 720, 390, 60]),
        row([0, 740, 390, 60]),
      ),
      null,
    ],
    [
      "a button that floats over a list's",
      view(
        [0, 0, 390, 844],
        {},
        button([0, 700, 390, 60]),
        view([300, 680, 60, 60], { style: { position: "absolute" } }, button([300, 680, 60, 60])),
      ),
      null,
    ],
  ])("%s", (_, planted, whole) => {
    expect(look([planted], whole)).toEqual([]);
  });

  test("the screen under another", () => {
    const screen = (kind: string) =>
      part("RNSScreen", [0, 0, 390, 844], {}, "", [text(kind, [20, 20, 40, 40])]);
    const stack = part("RNSScreenStack", [0, 0, 390, 844], {}, "", [
      screen("12 of 368"),
      screen("Chats and more of them"),
    ]);
    expect(look([stack])).toEqual([]);
  });
});

test("a place is named by the app's own parts around it, and a view is read as React has it now", () => {
  function MessageBox() {}
  function Pill() {}
  const made = (type: unknown, within: Made | null, stateNode?: unknown): Made => ({
    type,
    return: within,
    stateNode,
  });
  const box = made(MessageBox, made({ displayName: "FlashList" }, null));
  const pill = made({ type: { render: Pill } }, made("RCTView", box));
  const currentProps = {
    numberOfLines: 1,
    style: [{ fontSize: 13 }, [{ color: "red" }, null], undefined],
  };
  const words = made("RCTText", made({ displayName: "Text" }, pill), {
    canonical: { currentProps },
  });
  expect(placeOf(words)).toBe("MessageBox › Pill");
  const shown = partOf({
    tagName: "RN:Paragraph",
    childNodes: [{ childNodes: [], textContent: "12 of 368" }],
    textContent: "12 of 368",
    __internalInstanceHandle: words,
  });
  expect(shown).toMatchObject({
    kind: "Paragraph",
    props: { numberOfLines: 1 },
    style: { fontSize: 13, color: "red" },
  });
  expect(shown.parts()).toEqual([]);
  expect(shown.box()).toEqual({ x: 0, y: 0, width: 0, height: 0 });
});
