/**
 * The place FlashList keeps for the reader while rows land above theirs (`patches/@shopify%2Fflash-list`). The numbers
 * are the owner's phone's (Dec 22, 06:10:34): 312 pt into the 994 pt of room above the first row, four rows landed that
 * were taken for 747 pt and measured 2,798, and the text moved about 2,000 pt.
 */
import { afterEach, describe, expect, jest, test } from "bun:test";
import { createElement, useRef } from "react";
// @ts-expect-error react-dom carries no types here; only the hook's first render is needed.
import { renderToString } from "react-dom/server";
import "./fakeReactNative";

interface Row {
  readonly key: string;
  height: number;
  /** One that wraps: as high as this, divided by the list's width. */
  readonly wraps?: number;
  /** Not drawn yet: its height is what the list takes it for. */
  guessed?: boolean;
}

/** A list as the hook sees it: rows one under the other below a header, and a scroll view that moves by `scrollBy`. */
async function listAt(header: number, offset: number, rows: Row[]) {
  const { PlatformConfig } = await import(
    "../node_modules/@shopify/flash-list/dist/native/config/PlatformHelper.js"
  );
  PlatformConfig.supportsOffsetCorrection = true;
  const { useRecyclerViewController } = await import(
    "../node_modules/@shopify/flash-list/dist/recyclerview/hooks/useRecyclerViewController.js"
  );
  const state = { rows, header, native: offset, known: offset - header, params: {} };
  const top = (index: number) =>
    state.rows.slice(0, index).reduce((sum, row) => sum + row.height, 0);
  const manager = {
    isInitialScrollComplete: false,
    getInitialScrollIndex: () => state.rows.length - 1,
    animationOptimizationsEnabled: false,
    get firstItemOffset() {
      return state.header;
    },
    get props() {
      return { horizontal: false, data: state.rows, initialScrollIndexParams: state.params };
    },
    getIsFirstLayoutComplete: () => true,
    hasStableDataKeys: () => true,
    shouldMaintainVisibleContentPosition: () => true,
    getDataLength: () => state.rows.length,
    getDataKey: (index: number) => state.rows[index]?.key,
    getLayout: (index: number) => ({
      x: 0,
      y: top(index),
      height: state.rows[index]?.height,
      isHeightMeasured: state.rows[index]?.guessed !== true,
    }),
    getEngagedIndices: () => ({
      findValue: (match: (index: number) => boolean) => {
        const at = state.rows.findIndex((_, index) => match(index));
        return at < 0 ? undefined : at;
      },
    }),
    computeVisibleIndices: () => ({
      startIndex: Math.max(
        0,
        state.rows.findIndex((row, index) => top(index) + row.height > state.known),
      ),
      endIndex: state.rows.length - 1,
    }),
    getLastScrollOffset: () => state.known,
    noteMove: () => undefined,
    getAbsoluteLastScrollOffset: () => state.known + state.header,
    updateScrollOffset: (to: number) => {
      state.known = to - state.header;
      return undefined;
    },
  };
  let commit = () => {};
  let first = () => {};
  /** Where the list sent its scroll view, in order. */
  const scrolls: (number | "end")[] = [];
  const Probe = () => {
    const anchor = useRef({
      scrollBy: (by: number) => {
        state.native += by;
      },
    });
    const view = useRef({
      scrollTo: ({ y }: { y: number }) => scrolls.push(y),
      scrollToEnd: () => scrolls.push("end"),
    });
    const hook = useRecyclerViewController(
      manager as never,
      null as never,
      view as never,
      anchor as never,
    );
    commit = hook.applyOffsetCorrection;
    first = hook.applyInitialScrollIndex;
    return null;
  };
  renderToString(createElement(Probe));
  commit();
  return {
    state,
    scrolls,
    /** The list goes to its first place, the last row's (`params`). */
    first: (params: { readonly toEnd?: true; readonly viewOffset?: number }) => {
      state.params = params;
      first();
    },
    commit: () => commit(),
    /** Where a row's top is on the screen. */
    onScreen: (key: string) =>
      state.header + top(state.rows.findIndex((row) => row.key === key)) - state.native,
  };
}

const added = (height: number): Row[] =>
  ["a", "b", "c", "d"].map((key) => ({ key, height: height / 4, guessed: true }));

test("the row being read stays put while rows landing above it are measured taller than estimated", async () => {
  const list = await listAt(994, 312, [
    { key: "read", height: 45 },
    { key: "end", height: 6_000 },
  ]);
  const before = list.onScreen("read");
  list.state.rows = [...added(747), ...list.state.rows];
  list.commit();
  expect(list.onScreen("read")).toBeCloseTo(before);
  // The next passes draw and measure them, the nearest first.
  for (const [index, height] of [
    [3, 500],
    [2, 698],
    [1, 700],
    [0, 900],
  ] as const) {
    const row = list.state.rows[index];
    if (row !== undefined) Object.assign(row, { height, guessed: false });
    list.commit();
    expect(list.onScreen("read")).toBeCloseTo(before);
  }
});

test("the row being read stays put when the room above the first row goes", async () => {
  const list = await listAt(994, 1_300, [
    { key: "first", height: 200 },
    { key: "read", height: 900 },
  ]);
  const before = list.onScreen("read");
  list.state.header = 158;
  list.commit();
  expect(list.onScreen("read")).toBeCloseTo(before);
});

/** A phone's screen and the room above the first row while older messages are left. */
const VIEW = { width: 402, height: 874 };
const ROOM = 994;

/**
 * FlashList's own manager and hook over a screen of ours: a pass draws the rows the manager asks for, measures them at
 * their true height and corrects the place, as the list does after each layout. Thirty rows are read, `rest` points
 * down; `land` puts twelve taller ones above them.
 */
async function realListAt(
  rest: number,
  {
    rows = Array.from({ length: 30 }, (_, at) => ({ key: `r${at}`, height: 45 + (at % 5) * 60 })),
    roomAtEnd,
  }: { rows?: Row[]; readonly roomAtEnd?: () => number | undefined } = {},
) {
  const dist = "../node_modules/@shopify/flash-list/dist";
  const { PlatformConfig } = await import(`${dist}/native/config/PlatformHelper.js`);
  PlatformConfig.supportsOffsetCorrection = true;
  const { RecyclerViewManager } = await import(`${dist}/recyclerview/RecyclerViewManager.js`);
  const { useRecyclerViewController } = await import(
    `${dist}/recyclerview/hooks/useRecyclerViewController.js`
  );
  let view = VIEW;
  /** The width the rows were drawn at last. */
  let wide = view.width;
  const props = () => ({
    data: rows,
    keyExtractor: (row: Row) => row.key,
    renderItem: () => null,
    maintainVisibleContentPosition: {},
    roomAtEnd,
  });
  const manager = new RecyclerViewManager(props());
  let native = 0;
  let hook:
    | {
        applyOffsetCorrection: () => void;
        computeFirstVisibleIndexForOffsetCorrection: () => void;
        followHeld: () => void;
        handlerMethods: { holdBelow: (key: string, by: number) => void; drawEnd: () => boolean };
      }
    | undefined;
  const Probe = () => {
    const anchor = useRef({
      scrollBy: (by: number) => {
        native += by;
      },
    });
    hook = useRecyclerViewController(manager, null, useRef(null), anchor);
    return null;
  };
  renderToString(createElement(Probe));
  const drawn = (): number[] =>
    Array.from(
      manager.getRenderStack().values() as Iterable<{ index: number }>,
      ({ index }) => index,
    ).sort((a, b) => a - b);
  /** The row each view was drawn for last, and how many were drawn. */
  const shown = new Map<string, string | undefined>();
  let draws = 0;
  const draw = (): void => {
    for (const [view, { index }] of manager.getRenderStack() as Map<string, { index: number }>) {
      const key = rows[index]?.key;
      if (shown.get(view) !== key) draws += 1;
      shown.set(view, key);
    }
  };
  /** The scroll view tells where it is. */
  const tell = (): void => {
    manager.updateScrollOffset(native);
    hook?.computeFirstVisibleIndexForOffsetCorrection();
  };
  /** The list was given to iOS by the last pass: until then no scroll of iOS's is heard, a pass follows the one before. */
  let committed = false;
  /** One pass; true while the list has another one to do. */
  const pass = (): boolean => {
    committed = false;
    draw();
    manager.updateLayoutParams(view, ROOM);
    const before = drawn();
    const measured = before.flatMap((index) => {
      const row = rows[index];
      if (row === undefined) return [];
      const height = row.wraps === undefined ? row.height : row.wraps / wide;
      return [{ index, dimensions: { width: view.width, height } }];
    });
    wide = view.width;
    if (manager.modifyChildrenLayout(measured, rows.length, hook?.followHeld)) return true;
    committed = true;
    hook?.applyOffsetCorrection();
    return drawn().join() !== before.join();
  };
  /** Passes until none is left, `apart` ms between them; the scroll view tells its place in between, as iOS does. */
  const settle = (apart: number): void => {
    for (let left = 40; left > 0 && pass(); left--) {
      if (!committed) continue;
      jest.advanceTimersByTime(apart);
      tell();
    }
  };
  manager.updateLayoutParams(view, ROOM);
  manager.modifyChildrenLayout([], rows.length);
  settle(0);
  manager.isFirstPaintOnUiComplete = true;
  native = rest;
  manager.updateScrollOffset(rest);
  settle(0);
  return {
    pass,
    settle,
    /** Where the list says it stands, and where the scroll view is. */
    stands: () => ({ list: manager.getAbsoluteLastScrollOffset(), view: native }),
    land: (also: (rows: Row[]) => Row[] = (there) => there) => {
      const older = Array.from({ length: 12 }, (_, at) => ({
        key: `n${at}`,
        height: 300 + (at % 4) * 400,
      }));
      rows = [...older, ...also(rows)];
      manager.updateProps(props());
      manager.processDataUpdate();
    },
    /** How often a view was drawn for a row since the last time this was asked. */
    draws: (): number => {
      const count = draws;
      draws = 0;
      return count;
    },
    /** Something in a row grows by `by`, above the screen's top edge: the list is told, then the row is drawn so. */
    growAbove: (key: string, by: number) => {
      const row = rows.find((each) => each.key === key);
      if (row === undefined) throw new Error(`no row ${key}`);
      hook?.handlerMethods.holdBelow(key, by);
      row.height += by;
    },
    /** A finger takes the list `by` points on. */
    drag: (by: number) => {
      native += by;
      tell();
    },
    /** The list gets another width; its passes are over before the scroll view tells anything. */
    turn: (width: number) => {
      view = { ...view, width };
      for (let left = 40; left > 0 && pass(); left--);
    },
    /** The list draws its end before the app takes it there; false: it is drawn. */
    drawEnd: (): boolean => hook?.handlerMethods.drawEnd() === true,
    /** The app takes the list to its end. */
    toEnd: () => {
      native =
        ROOM + manager.getChildContainerDimensions().height + (roomAtEnd?.() ?? 0) - view.height;
    },
    /** The rows on screen, by their places, that are not drawn. */
    missing: (): string[] => {
      const there = new Set(drawn());
      return rows.flatMap((row, index) => {
        const { y, height } = manager.getLayout(index);
        const top = ROOM + y - native;
        return top < view.height && top + height > 0 && !there.has(index) ? [row.key] : [];
      });
    },
    /** The row at the top of the screen. */
    first: (): string | undefined =>
      rows[Math.max(0, manager.computeVisibleIndices().startIndex)]?.key,
    onScreen: (key: string): number =>
      ROOM + manager.getLayout(rows.findIndex((row) => row.key === key)).y - native,
  };
}

describe("a busy phone, whose measuring passes come long after the rows landed", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  for (const [where, rest, key] of [
    ["in the room above the first row", 312, "r0"],
    ["further down", 1_200, "r3"],
  ] as const)
    for (const apart of [0, 60, 150, 400, 1_000])
      test(`resting ${where}, ${apart} ms between passes: the text stays put`, async () => {
        jest.useFakeTimers();
        const list = await realListAt(rest);
        const before = list.onScreen(key);
        list.land();
        list.settle(apart);
        jest.advanceTimersByTime(1_000);
        list.settle(apart);
        expect(list.onScreen(key)).toBeCloseTo(before);
      });

  test("a finger moves the list meanwhile: the row it stops at is the one kept", async () => {
    jest.useFakeTimers();
    const list = await realListAt(1_200);
    list.land();
    for (let passes = 0; passes < 3; passes++) list.pass();
    jest.advanceTimersByTime(150);
    list.drag(-800);
    list.pass();
    const key = list.first() ?? "";
    const before = list.onScreen(key);
    list.settle(150);
    expect(list.onScreen(key)).toBeCloseTo(before);
  });
});

describe("older messages land while a chat is read", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  // On the owner's phone every row in view was drawn twice for each window of older ones, 40 to 100 ms (Dec 29).
  for (const [where, rest, most] of [
    ["near its top", 1_100, 3],
    ["in its middle", 2_600, 0],
    ["at its end", 5_000, 0],
  ] as const)
    test(`${where}: of the rows there none is drawn again`, async () => {
      jest.useFakeTimers();
      const list = await realListAt(rest);
      list.settle(16);
      list.draws();
      list.land();
      list.settle(16);
      expect(list.draws()).toBeLessThanOrEqual(most);
      expect(list.missing()).toEqual([]);
    });

  for (const [what, also] of [
    [
      "the first of the rows there becomes another",
      (rows) => [{ key: "f", height: 90 }, ...rows.slice(1)],
    ],
    ["an answer comes at the end", (rows) => [...rows, { key: "answer", height: 700 }]],
    ["the last row becomes another", (rows) => [...rows.slice(0, -1), { key: "done", height: 80 }]],
  ] as const satisfies readonly (readonly [string, (rows: Row[]) => Row[]])[])
    test(`and ${what}: the text stays put`, async () => {
      jest.useFakeTimers();
      const list = await realListAt(2_600);
      const read = list.first() ?? "";
      const before = list.onScreen(read);
      list.land(also);
      list.settle(16);
      expect(list.onScreen(read)).toBeCloseTo(before);
      expect(list.missing()).toEqual([]);
    });
});

describe("a diagram that takes its true height above the screen's top edge", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  // Resting 1,200 down, the screen's top edge is in r2: r1 stands above it, r3 under it.
  for (const [where, key] of [
    ["in the row the edge goes through", "r2"],
    ["in a row above that one", "r1"],
  ] as const)
    for (const by of [370, -120])
      test(`${where}, by ${by}: the text under it stays put`, async () => {
        jest.useFakeTimers();
        const list = await realListAt(1_200);
        expect(list.first()).toBe("r2");
        const before = list.onScreen("r3");
        list.growAbove(key, by);
        list.settle(60);
        jest.advanceTimersByTime(1_000);
        list.settle(60);
        expect(list.onScreen("r3")).toBeCloseTo(before);
      });
});

describe("a message sent from further up takes the chat to its end", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  for (const height of [45, 400, 1_500])
    test(`with rows of ${height} points: the last of them are drawn by the time it goes there`, async () => {
      jest.useFakeTimers();
      const rows = Array.from({ length: 120 }, (_, at) => ({
        key: `r${at}`,
        height: at < 100 ? 300 : height,
      }));
      const list = await realListAt(200, { rows, roomAtEnd: () => 121 });
      let layouts = 0;
      while (list.drawEnd()) {
        layouts += 1;
        for (let left = 40; left > 0 && list.pass(); left--);
      }
      expect(layouts).toBeGreaterThan(0);
      expect(layouts).toBeLessThan(5);
      list.toEnd();
      expect(list.missing()).toEqual([]);
    });

  test("one that nothing keeps at its end is left alone", async () => {
    jest.useFakeTimers();
    const list = await realListAt(200, { roomAtEnd: () => undefined });
    const before = list.stands();
    expect(list.drawEnd()).toBe(false);
    expect(list.stands()).toEqual(before);
  });
});

describe("a column beside the chat comes or goes, and every row wraps anew", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  const long = (): Row[] =>
    Array.from({ length: 80 }, (_, at) => ({
      key: `r${at}`,
      height: 0,
      wraps: 100_000 + (at % 7) * 60_000,
    }));

  for (const [from, to] of [
    [520, 900],
    [900, 520],
  ] as const) {
    test(`from ${from} to ${to} points: what is read stays, and is drawn before the list tells where it is`, async () => {
      jest.useFakeTimers();
      const list = await realListAt(0, { rows: long() });
      list.turn(from);
      list.drag(ROOM + 9_000);
      list.settle(0);
      const read = list.first() ?? "";
      const before = list.onScreen(read);
      list.turn(to);
      expect(list.missing()).toEqual([]);
      expect(list.onScreen(read)).toBeCloseTo(before);
      expect(list.stands().list).toBeCloseTo(list.stands().view);
    });

    test(`from ${from} to ${to} points: a chat at its end has its last rows drawn as it goes there`, async () => {
      jest.useFakeTimers();
      const list = await realListAt(0, { rows: long(), roomAtEnd: () => 121 });
      list.turn(from);
      list.toEnd();
      list.drag(0);
      list.settle(0);
      list.turn(to);
      list.toEnd();
      expect(list.missing()).toEqual([]);
      expect(list.stands().list).toBeCloseTo(list.stands().view);
    });
  }
});

test("the list knows where it stands after rows landed, though it hears no scroll of its own correction", async () => {
  jest.useFakeTimers();
  try {
    const list = await realListAt(1_200);
    list.land();
    for (let left = 40; left > 0 && list.pass(); left--);
    const { list: said, view } = list.stands();
    expect(view).not.toBe(1_200);
    expect(said).toBeCloseTo(view);
  } finally {
    jest.useRealTimers();
  }
});

test("a chat opens at its end, not at the top of its last reply, however often the list goes to its first place", async () => {
  jest.useFakeTimers();
  try {
    const list = await listAt(0, 0, [
      { key: "a", height: 300 },
      { key: "long", height: 4_000 },
    ]);
    list.first({ toEnd: true });
    jest.advanceTimersByTime(50);
    expect(list.scrolls).toEqual(["end", "end"]);
    list.scrolls.length = 0;
    list.first({ viewOffset: 40 });
    jest.advanceTimersByTime(50);
    expect(list.scrolls).toEqual([340, 340]);
  } finally {
    jest.useRealTimers();
  }
});

test("a chat opens where it was left: rows above that measured meanwhile do not send it back to the older place", async () => {
  jest.useFakeTimers();
  try {
    const above = { key: "above", height: 300 };
    const list = await listAt(0, 0, [above, { key: "left", height: 4_000 }]);
    list.first({ viewOffset: 40 });
    // The next layout of the same turn: the row above is measured.
    above.height = 900;
    list.first({ viewOffset: 40 });
    jest.advanceTimersByTime(50);
    expect(list.scrolls).toEqual([340, 940, 940, 940]);
  } finally {
    jest.useRealTimers();
  }
});

test("a chat left at its very first words opens there and says so, though a list at its top tells no scroll", async () => {
  jest.useFakeTimers();
  try {
    const list = await listAt(158, 0, [{ key: "first", height: 300 }]);
    // As FlashList counts itself before anything scrolled: at its first row, below the header.
    list.state.known = 0;
    list.first({ viewOffset: -158 });
    jest.advanceTimersByTime(50);
    expect(list.scrolls).toEqual([0, 0]);
    expect(list.state.known).toBe(-158);
  } finally {
    jest.useRealTimers();
  }
});

test("a list that opens in its middle draws the row it opens at and those next to it, none over another", async () => {
  const { RecyclerViewManager } = await import(
    "../node_modules/@shopify/flash-list/dist/recyclerview/RecyclerViewManager.js"
  );
  // A thread that opens at its question: how high a text is, is known only from the few drawn, and changes with each.
  const rows = Array.from({ length: 100 }, (_, at) =>
    at % 5 === 0
      ? { key: `r${at}`, type: "line", height: 28 }
      : { key: `r${at}`, type: "text", height: 700 + ((at * 37) % 11) * 180 },
  );
  const opensAt = 28;
  const manager = new RecyclerViewManager({
    data: rows,
    keyExtractor: (row: (typeof rows)[number]) => row.key,
    getItemType: (row: (typeof rows)[number]) => row.type,
    renderItem: () => null,
    initialScrollIndex: opensAt,
  } as never);
  const drawn = (): number[] =>
    [...manager.getRenderStack().values()].map(({ index }) => index).sort((a, b) => a - b);
  const settle = () => {
    for (let pass = 0, more = true; more && pass < 50; pass += 1) {
      manager.updateLayoutParams(VIEW, 0);
      const measured = drawn().map((index) => ({
        index,
        dimensions: { width: VIEW.width, height: rows[index]?.height ?? 0 },
      }));
      more = manager.modifyChildrenLayout(measured, rows.length);
    }
  };
  const inOrder = () => {
    const from = drawn()[0] ?? 0;
    expect(drawn()).toEqual(drawn().map((_, at) => from + at));
    for (const index of drawn().slice(1)) {
      const above = manager.getLayout(index - 1);
      expect(manager.getLayout(index).y).toBeCloseTo(above.y + above.height);
    }
  };
  settle();
  inOrder();
  expect(drawn()).toContain(opensAt);
  // Once it is on the screen, those around it are drawn too.
  manager.isFirstPaintOnUiComplete = true;
  settle();
  inOrder();
  expect(drawn()).toContain(opensAt);
});
