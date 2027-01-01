import { afterEach, beforeEach, expect, mock, test, vi } from "bun:test";
import "./fakeFiles";
import "./fakeReactNative";

// The update look before the phone can reach the server (launch before Tailscale is up) is retried quietly and
// reported only when it lasts; any other failure is reported at once.
const DNS =
  "Failed to check for update: Unknown error: A server with the specified hostname could not be found.";
/** What a look made while the tunnel wakes again gets (the iPhone's report, 2026-12-09). */
const TIMEOUT = "Failed to check for update: Unknown error: The request timed out.";
/** And what iOS once said of the same address that worked before and after (the iPhone, 2026-12-24). */
const BAD_URL = "Failed to check for update: Unknown error: bad URL";
const checks: Array<() => Promise<{ isAvailable: boolean }>> = [];
let checkCalls = 0;
let logEntries: Array<{ timestamp: number; level: string; code: string; message: string }> = [];
const reported: string[] = [];
let reloads = 0;
/** Each reload's outcome in turn; by default it never settles, as a reload under way ends this run. */
const reloadAnswers: Array<() => Promise<void>> = [];

(globalThis as { __DEV__?: boolean }).__DEV__ = false;
mock.module("expo-updates", () => ({
  isEnabled: true,
  checkForUpdateAsync: () => {
    checkCalls += 1;
    return (checks.shift() ?? (async () => ({ isAvailable: false })))();
  },
  fetchUpdateAsync: async () => undefined,
  readLogEntriesAsync: async () => logEntries,
  reloadAsync: () => {
    reloads += 1;
    return (reloadAnswers.shift() ?? (() => new Promise<void>(() => undefined)))();
  },
}));
// The rest of it stays as it is: a test file that runs after this one in the same process reads that.
const diagnostics = { ...(await import("../src/diagnostics")) };
mock.module("../src/diagnostics", () => ({
  ...diagnostics,
  reportProblem: (message: string) => reported.push(message),
  restarting: () => undefined,
}));
mock.module("../src/updatePrefs", () => ({ autoDownloadUpdates: () => false }));

const { lookForBundleUpdate, restartIntoUpdate } = await import("../src/bundleUpdates");

const failing = (message: string) => async () => {
  throw new Error(message);
};
/** Lets the look's promise chain settle, then the next retry timer fire. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}
let clock = Date.now() + 60 * 60_000;
/** Each look starts past the ten-minute gap, so it is not skipped. */
const nextLookTime = () => {
  clock += 11 * 60_000;
  return clock;
};

beforeEach(() => {
  checks.length = 0;
  checkCalls = 0;
  reported.length = 0;
  logEntries = [];
  vi.useFakeTimers();
});
// Bun runs every test file in one process: fake timers left on make the next file's `Bun.sleep` never wake (the
// phone CI's test step hung an hour on paced.test.ts after this file, 2026-12-21).
afterEach(() => {
  vi.useRealTimers();
});

test("a server not reached at launch is retried quietly until it answers", async () => {
  checks.push(failing(DNS), failing(TIMEOUT), failing(BAD_URL));
  lookForBundleUpdate(nextLookTime());
  for (let i = 0; i < 4; i++) {
    await settle();
    vi.advanceTimersByTime(20_000);
  }
  await settle();
  expect(checkCalls).toBe(4);
  expect(reported).toEqual([]);
  vi.useRealTimers();
});

test("a server still not reached after the quiet retries is reported once", async () => {
  for (let i = 0; i < 10; i++) checks.push(failing(DNS));
  lookForBundleUpdate(nextLookTime());
  for (let i = 0; i < 10; i++) {
    await settle();
    vi.advanceTimersByTime(20_000);
  }
  await settle();
  expect(checkCalls).toBe(7);
  expect(reported).toEqual([`Could not download an update. ${DNS}.`]);
  vi.useRealTimers();
});

test("any other failure is reported at once and not retried", async () => {
  checks.push(failing("Failed to check for update: the manifest signature is wrong"));
  lookForBundleUpdate(nextLookTime());
  await settle();
  vi.advanceTimersByTime(60_000);
  await settle();
  expect(checkCalls).toBe(1);
  expect(reported).toEqual([
    "Could not download an update. Failed to check for update. The manifest signature is wrong.",
  ]);
  vi.useRealTimers();
});

test("Expo's own log reports other errors but not an unreached server", async () => {
  const now = Date.now() + 60_000;
  logEntries = [
    { timestamp: now, level: "error", code: "Unknown", message: `Unknown error: ${DNS}` },
    {
      timestamp: now,
      level: "error",
      code: "Unknown",
      message: "Unknown error: The request timed out.",
    },
    {
      timestamp: now + 1,
      level: "error",
      code: "UpdateFailedToLoad",
      message: "asset hash mismatch",
    },
  ];
  lookForBundleUpdate(nextLookTime());
  await settle();
  expect(reported).toEqual(["expo-updates error UpdateFailedToLoad: asset hash mismatch"]);
  vi.useRealTimers();
});

// Five taps on Restart in five seconds started five reloads; the overlap crashed the app and expo-updates marked the
// update as failed, never offering it again (2026-12-21).
test("Restart reloads once however often it is tapped, and again only after a reload that failed", async () => {
  const screensGo = async () => {
    vi.advanceTimersByTime(200);
    await settle();
  };
  reloadAnswers.push(failing("reload refused"));
  restartIntoUpdate();
  restartIntoUpdate();
  // The screens go first (`reload.ts`).
  expect(reloads).toBe(0);
  await screensGo();
  expect(reloads).toBe(1);
  expect(reported).toEqual(["Could not restart to install the update. Reload refused."]);
  for (let i = 0; i < 5; i++) restartIntoUpdate();
  await screensGo();
  expect(reloads).toBe(2);
});
