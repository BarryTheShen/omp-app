import { expect, test } from "bun:test";
import { updateBannerState } from "../src/updateBannerState";

const idle = {
  enabled: true,
  isUpdateAvailable: false,
  isDownloading: false,
  downloadProgress: undefined,
  isUpdatePending: false,
};

test("a download shows its share, clamped, and none before it says", () => {
  expect(updateBannerState({ ...idle, isDownloading: true, downloadProgress: 0.42 }, null)).toEqual(
    { kind: "downloading", share: 0.42 },
  );
  expect(updateBannerState({ ...idle, isDownloading: true, downloadProgress: 1.3 }, null)).toEqual({
    kind: "downloading",
    share: 1,
  });
  expect(updateBannerState({ ...idle, isDownloading: true }, null)).toEqual({
    kind: "downloading",
    share: null,
  });
});

test("an update that is in offers Restart until Later; nothing shows idle or with updates off", () => {
  expect(updateBannerState({ ...idle, isUpdatePending: true }, null)).toEqual({ kind: "ready" });
  expect(updateBannerState({ ...idle, isUpdatePending: true }, "ready")).toEqual({ kind: "none" });
  expect(updateBannerState(idle, null)).toEqual({ kind: "none" });
  expect(
    updateBannerState(
      { ...idle, enabled: false, isDownloading: true, downloadProgress: 0.5 },
      null,
    ),
  ).toEqual({ kind: "none" });
});

test("an update found and not downloaded is offered until Later", () => {
  expect(updateBannerState({ ...idle, isUpdateAvailable: true }, null)).toEqual({
    kind: "available",
  });
  expect(updateBannerState({ ...idle, isUpdateAvailable: true }, "available")).toEqual({
    kind: "none",
  });
  // Found, then downloading (Download pressed): the bar, not the offer.
  expect(
    updateBannerState({ ...idle, isUpdateAvailable: true, isDownloading: true }, null),
  ).toEqual({ kind: "downloading", share: null });
});

test("Later on the offer still shows Restart for a download asked for afterwards", () => {
  expect(
    updateBannerState({ ...idle, isUpdateAvailable: true, isUpdatePending: true }, "available"),
  ).toEqual({ kind: "ready" });
});
