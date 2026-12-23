/**
 * One stand-in for react-native, for every test that needs it: Bun keeps the first stand-in's export names for the whole
 * run, so a test file naming fewer of them failed the next one, in the order the build Mac lists the files.
 */
import { mock } from "bun:test";

/** The addresses given to the share sheet. */
export const shared: string[] = [];

mock.module("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
  I18nManager: { isRTL: false },
  Linking: { openSettings: async () => undefined },
  // An iPhone draws three pixels to a point.
  PixelRatio: { getPixelSizeForLayoutSize: (points: number) => Math.round(points * 3) },
  Platform: { OS: "ios" },
  Share: { share: async ({ url }: { url: string }) => void shared.push(url) },
}));
