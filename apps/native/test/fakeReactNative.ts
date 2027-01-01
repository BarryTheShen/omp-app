/**
 * One stand-in for react-native, for every test that needs it: Bun keeps the first stand-in's export names for the whole
 * run, so a test file naming fewer of them failed the next one, in the order the build Mac lists the files.
 */
import { mock } from "bun:test";
import { views } from "./fakeViews";

/** The addresses given to the share sheet. */
export const shared: string[] = [];
/** The addresses opened outside the app, and the words of the alerts shown. */
export const opened: string[] = [];
export const alerts: string[] = [];
/** The link iOS started the app with. */
export const startedWith: { link: string | null } = { link: null };

const appListeners = new Set<(state: string) => void>();
/** Whether the app is in front: "active", or "background" once it was put away. */
export const appState = {
  now: "active",
  set(state: "active" | "background") {
    appState.now = state;
    for (const listener of [...appListeners]) listener(state);
  },
};

mock.module("react-native", () => ({
  ...views,
  Alert: { alert: (_title: string, words: string) => void alerts.push(words) },
  AppState: {
    get currentState() {
      return appState.now;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      appListeners.add(listener);
      return { remove: () => appListeners.delete(listener) };
    },
  },
  Dimensions: { get: () => ({ width: 390, height: 844 }) },
  I18nManager: { isRTL: false },
  Image: { getSize: async () => ({ width: 1200, height: 600 }) },
  Linking: {
    getInitialURL: async () => startedWith.link,
    openSettings: async () => undefined,
    openURL: async (url: string) => void opened.push(url),
  },
  // An iPhone draws three pixels to a point.
  PixelRatio: {
    getPixelSizeForLayoutSize: (points: number) => Math.round(points * 3),
    roundToNearestPixel: (points: number) => Math.round(points * 3) / 3,
  },
  Platform: { OS: "ios" },
  Share: { share: async ({ url }: { url: string }) => void shared.push(url) },
}));

// Its taps in the hand, which a computer has none of.
mock.module("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy" },
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
  impactAsync: async () => undefined,
  notificationAsync: async () => undefined,
  selectionAsync: async () => undefined,
}));
