// Settings → App's words in the Qt app (`qml/appwords.mjs`), as the web's `SearchSection.tsx` says them.
import { describe, expect, test } from "bun:test";
import * as qt from "../qml/appwords.mjs";

const status = (patch: object) => ({
  chats: 0,
  indexed: 0,
  indexing: false,
  problem: null,
  ...patch,
});

describe("search by meaning's words", () => {
  test("how far the index is", () => {
    expect(qt.indexWords(status({ problem: "401 from the service" }))).toBe(
      "Indexing stopped: 401 from the service",
    );
    expect(qt.indexWords(status({ indexing: true }))).toBe("Looking for chats to index…");
    expect(qt.indexWords(status({}))).toBe("No chat indexed yet.");
    expect(qt.indexWords(status({ chats: 1, indexed: 1 }))).toBe("1 of 1 chat indexed.");
    expect(qt.indexWords(status({ chats: 12, indexed: 5, indexing: true }))).toBe(
      "5 of 12 chats indexed; indexing now.",
    );
  });

  test("a test of the service, and when the index is read again", () => {
    expect(qt.testWords({ ok: true, ms: 84, dimensions: 1024 })).toBe(
      "It answered in 84 ms with vectors of 1024 numbers.",
    );
    expect(qt.testWords({ ok: false, ms: 0, message: "connection refused" })).toBe(
      "It did not answer: connection refused",
    );
    const state = (enabled: boolean, patch: object) => ({
      settings: { enabled },
      status: status(patch),
    });
    expect(qt.indexFollowing(state(true, { chats: 3, indexed: 1 }))).toBe(true);
    expect(qt.indexFollowing(state(true, { chats: 3, indexed: 3, indexing: true }))).toBe(true);
    expect(qt.indexFollowing(state(true, { chats: 3, indexed: 3 }))).toBe(false);
    expect(qt.indexFollowing(state(false, { chats: 3, indexed: 1 }))).toBe(false);
    expect(qt.indexFollowing(null)).toBe(false);
  });
});

describe("the devices' words", () => {
  test("a panel's app, and what allowing its request means", () => {
    expect(qt.panelInside({})).toBeNull();
    expect(qt.panelInside({ framed: true })).toBe("another app that did not say which");
    expect(qt.panelInside({ framedBy: "moz-extension://1a2b3c4d5e6f" })).toBe(
      "a Firefox or Zen extension (moz-extension://1a2b3c4d…)",
    );
    expect(qt.panelInside({ framedBy: "chrome-extension://abc" })).toBe(
      "a Chrome or Edge extension (chrome-extension://abc)",
    );
    expect(qt.panelInside({ framedBy: "vscode-webview://x" })).toBe("VS Code");
    expect(qt.panelInside({ framedBy: "https://siyuan.example:8443" })).toBe("siyuan.example:8443");
    expect(qt.panelWarning({ name: "a" })).toBeNull();
    expect(qt.panelWarning({ framed: true })).toBe(
      "In a panel inside another app that did not say which. It will hold this device's key.",
    );
    expect(qt.panelWarning({ framedBy: "vscode-file://x", framedBefore: null })).toBe(
      "In a panel inside VS Code. It will hold this device's key. This app has not paired before.",
    );
    expect(qt.panelWarning({ framedBy: "vscode-file://x", framedBefore: "Laptop VS Code" })).toBe(
      "In a panel inside VS Code. It will hold this device's key. The same app paired before as Laptop VS Code.",
    );
  });

  test("how long ago, the code and its link", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    expect(
      [5_000, 42_000, 5 * 60_000, 3 * 3_600_000, 50 * 3_600_000].map((ago) =>
        qt.relTime(now - ago, now),
      ),
    ).toEqual(["now", "42s ago", "5m ago", "3h ago", "2d ago"]);
    expect(qt.relTime(Number.NaN, now)).toBe("");
    expect(qt.seenWords({ lastSeenAt: null }, now)).toBe("Not connected yet");
    expect(qt.seenWords({ lastSeenAt: "2026-12-05T11:59:00Z" }, now)).toBe("Last seen 1m ago");
    expect(qt.formatPairingCode("ABCD1234")).toBe("ABCD-1234");
    expect(qt.pairingLink("https://omp.example.com//", "ABCD1234")).toBe(
      "https://omp.example.com/#pair=ABCD1234",
    );
    expect(qt.DEVICE_KIND_WORDS["desktop-window"]).toBe("desktop window");
  });
});
