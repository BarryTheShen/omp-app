import { expect, test } from "bun:test";
import { updateBannerState } from "../src/updateBannerState";

const idle = {
  enabled: true,
  isDownloading: false,
  downloadProgress: undefined,
  isUpdatePending: false,
};

test("a download shows its share, clamped, and none before it says", () => {
  expect(
    updateBannerState({ ...idle, isDownloading: true, downloadProgress: 0.42 }, false),
  ).toEqual({
    kind: "downloading",
    share: 0.42,
  });
  expect(updateBannerState({ ...idle, isDownloading: true, downloadProgress: 1.3 }, false)).toEqual(
    {
      kind: "downloading",
      share: 1,
    },
  );
  expect(updateBannerState({ ...idle, isDownloading: true }, false)).toEqual({
    kind: "downloading",
    share: null,
  });
});

test("an update that is in offers Restart until Later; nothing shows idle or with updates off", () => {
  expect(updateBannerState({ ...idle, isUpdatePending: true }, false)).toEqual({ kind: "ready" });
  expect(updateBannerState({ ...idle, isUpdatePending: true }, true)).toEqual({ kind: "none" });
  expect(updateBannerState(idle, false)).toEqual({ kind: "none" });
  expect(
    updateBannerState(
      { ...idle, enabled: false, isDownloading: true, downloadProgress: 0.5 },
      false,
    ),
  ).toEqual({ kind: "none" });
});
