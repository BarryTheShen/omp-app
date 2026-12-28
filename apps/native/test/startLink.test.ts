/** The link that started the app is followed once, not again after each reload of the app in place. */
import { beforeEach, expect, test } from "bun:test";
import { files } from "./fakeFiles";
import { startedWith } from "./fakeReactNative";

const { forgetStart, markReload, startLink } = await import("../src/startLink");

const LINK = "ompapp-native://chat/a";

beforeEach(() => {
  files.clear();
  forgetStart();
  startedWith.link = LINK;
});

test("a notification's chat opens at the start, not once more after a reload", async () => {
  expect(await startLink()).toBe(LINK);
  expect(await startLink()).toBeNull();
  // Into an update (`reloadApp`).
  markReload();
  // The next run: iOS still gives the link the app itself was started with.
  forgetStart();
  expect(await startLink()).toBeNull();
  // Started from that notification again.
  forgetStart();
  expect(await startLink()).toBe(LINK);
  // Into an update that waited at the start, before the link was followed.
  forgetStart();
  markReload();
  expect(await startLink()).toBe(LINK);
  // A reload that did not come to pass.
  markReload();
  markReload(true);
  forgetStart();
  expect(await startLink()).toBe(LINK);
});
