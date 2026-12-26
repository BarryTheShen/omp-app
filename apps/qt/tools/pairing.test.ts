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
      expect(qt.notifyBody(request)).toBe(
        `${request.name} shows ${request.code}${notice === null ? "" : `. ${notice}`}`,
      );
    }
    expect(qt.digits("123456")).toBe("123 456");
  });

  test("where a request comes from, and the title for one and for several", () => {
    const from = (place: string, machine: string | null = null) => qt.fromWords({ place, machine });
    expect(from("here")).toBe(
      "The server sees it come from its own computer, or through a tunnel there.",
    );
    expect(from("tailnet", "pixel-9")).toBe(
      "The server sees it come from pixel-9 in your tailnet.",
    );
    expect(from("tailnet")).toBe("The server sees it come from a device in your tailnet.");
    expect(from("outside")).toBe("The server sees it come from outside your tailnet.");
    expect(from("unknown")).toBe("The server cannot tell where it comes from.");
    expect([1, 2, 3].map(qt.askTitle)).toEqual([
      "A device wants to pair",
      "2 devices want to pair",
      "3 devices want to pair",
    ]);
  });

  test("the device that scanned a code: its own words as they are, its computer where its name does not say it", () => {
    const code = { state: "asks", name: "A <b> & B", kind: "browser", machine: null };
    const rest =
      " scanned the code and asks to pair. Once paired, it can use the app as you: your chats, files and settings.";
    expect(qt.scannedWords(code)).toBe(`<b>A &lt;b> &amp; B</b> (browser)${rest}`);
    expect(qt.scannedWords({ ...code, machine: "<i>" })).toBe(
      `<b>A &lt;b> &amp; B</b> (browser) on &lt;i>${rest}`,
    );
    const named = { ...code, name: "Firefox on desk", machine: "desk" };
    expect(qt.scannedWords(named)).toBe(`<b>Firefox on desk</b> (browser)${rest}`);
  });

  test("what stands in a shown code's place, and its button", () => {
    const says = (state: string, more: object = {}) => {
      const said = qt.codeSays({ state, ...more });
      return said && [said.words, said.next];
    };
    expect(says("shown")).toBeNull();
    expect(says("asks")).toBeNull();
    expect(says("making")).toEqual(["Making a code…", ""]);
    expect(says("failed", { message: "No." })).toEqual(["No.", "New code"]);
    expect(says("allowed", { name: "Phone" })).toEqual(["Phone is paired.", "Pair another device"]);
    expect(says("denied", { name: "Phone" })).toEqual(["Phone was turned down.", "New code"]);
    expect(says("twice")).toEqual([
      "Two devices scanned this code, so neither was let in. If only one of them was yours, somebody else saw the code.",
      "New code",
    ]);
    expect(says("over")).toEqual(["The code has run out.", "New code"]);
  });
});
