import { describe, expect, test } from "bun:test";
import { DEVICE_KIND_WORDS } from "../../ui/src/pairing/deviceKinds";
import * as web from "../../ui/src/pairing/panelWords";
import * as qt from "../qml/pairing.mjs";

// The desktop app's "A device wants to pair" prompt and notification say what the web app's say.

const frames = [
  {},
  { framed: false },
  { framed: true },
  { framedBy: "moz-extension://1a2b3c4d-5e6f-7a8b" },
  { framedBy: "moz-extension://1a2b" },
  { framedBy: "chrome-extension://abcdefghijklmnop", framedBefore: null },
  { framedBy: "chrome-extension://abcdefghijklmnop", framedBefore: "Edge on the laptop" },
  { framedBy: "vscode-webview://0123456789" },
  { framedBy: "vscode-file://vscode-app", framedBefore: "VS Code" },
  { framedBy: "https://notes.example.com", framedBefore: null },
  { framed: true, framedBy: "http://127.0.0.1:6806" },
];

describe("a request to pair in the web app's words", () => {
  test("each device kind", () => {
    expect(qt.KIND_WORDS).toEqual(DEVICE_KIND_WORDS);
  });

  test("the app a panel is inside, and the warning for it", () => {
    for (const frame of frames) {
      expect(qt.panelInside(frame)).toBe(web.panelInside(frame));
      expect(qt.panelWarning(frame)).toBe(web.panelWarning(frame));
    }
  });

  test("the notification's body, as RequestPrompt.tsx raises it", () => {
    for (const frame of frames) {
      const request = { name: "Pixel tablet", code: "123456", ...frame };
      const notice = web.panelWarning(request);
      expect(qt.notifyBody(request)).toBe(`${request.name} shows ${request.code}${notice === null ? "" : `. ${notice}`}`);
    }
    expect(qt.digits("123456")).toBe("123 456");
  });
});
