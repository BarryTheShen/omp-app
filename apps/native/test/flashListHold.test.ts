/**
 * The place FlashList keeps for the reader while rows land above theirs (`patches/@shopify%2Fflash-list`). The numbers
 * are the owner's phone's (Dec 22, 06:10:34): 312 pt into the 994 pt of room above the first row, four rows landed that
 * were taken for 747 pt and measured 2,798, and the text moved about 2,000 pt.
 */
import { expect, mock, test } from "bun:test";
import { createElement, useRef } from "react";
// @ts-expect-error react-dom carries no types here; only the hook's first render is needed.
import { renderToString } from "react-dom/server";

mock.module("react-native", () => ({
  I18nManager: { isRTL: false },
  Linking: { openSettings: async () => undefined },
  Platform: { OS: "ios" },
}));

interface Row {
  readonly key: string;
  height: number;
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
  const state = { rows, header, native: offset, known: offset - header };
  const top = (index: number) =>
    state.rows.slice(0, index).reduce((sum, row) => sum + row.height, 0);
  const manager = {
    ignoreScrollEvents: false,
    animationOptimizationsEnabled: false,
    get firstItemOffset() {
      return state.header;
    },
    get props() {
      return { horizontal: false, data: state.rows };
    },
    getIsFirstLayoutComplete: () => true,
    hasStableDataKeys: () => true,
    shouldMaintainVisibleContentPosition: () => true,
    getDataLength: () => state.rows.length,
    getDataKey: (index: number) => state.rows[index]?.key,
    getLayout: (index: number) => ({ x: 0, y: top(index), height: state.rows[index]?.height }),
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
    }),
    getAbsoluteLastScrollOffset: () => state.known + state.header,
    updateScrollOffset: (to: number) => {
      state.known = to - state.header;
      return undefined;
    },
  };
  let commit = () => {};
  const Probe = () => {
    const anchor = useRef({
      scrollBy: (by: number) => {
        state.native += by;
      },
    });
    commit = useRecyclerViewController(
      manager as never,
      null as never,
      useRef(null) as never,
      anchor as never,
    ).applyOffsetCorrection;
    return null;
  };
  renderToString(createElement(Probe));
  commit();
  return {
    state,
    commit: () => commit(),
    /** Where a row's top is on the screen. */
    onScreen: (key: string) =>
      state.header + top(state.rows.findIndex((row) => row.key === key)) - state.native,
  };
}

const added = (height: number): Row[] =>
  ["a", "b", "c", "d"].map((key) => ({ key, height: height / 4 }));

test("the row being read stays put while rows landing above it are measured taller than estimated", async () => {
  const list = await listAt(994, 312, [
    { key: "read", height: 45 },
    { key: "end", height: 6_000 },
  ]);
  const before = list.onScreen("read");
  list.state.rows = [...added(747), ...list.state.rows];
  list.commit();
  expect(list.onScreen("read")).toBeCloseTo(before);
  // The next passes measure them, some at a time.
  for (const [index, height] of [900, 700, 698, 500].entries()) {
    const row = list.state.rows[index];
    if (row !== undefined) row.height = height;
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
