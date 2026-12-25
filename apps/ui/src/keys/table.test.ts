import { describe, expect, test } from "vitest";
import {
  appleTable,
  BINDINGS,
  chords,
  collisions,
  type KeyBinding,
  keycap,
  normalize,
  withCommand,
} from "./table";

const apple: readonly KeyBinding[] = Object.entries(appleTable()).map(([id, binding]) => ({
  id,
  ...binding,
}));

/**
 * What a browser tab keeps for its own tabs and windows (Chromium's reserved commands,
 * `chrome/browser/ui/accelerator_table.cc` `kReservedCommandIds`; Firefox since version 48, Mozilla bug 1291706): the page
 * never gets these keys. ⌘⇧Q is macOS's Log Out.
 */
const TAB_KEEPS = new Set(
  [
    ...[
      "t",
      "w",
      "n",
      "shift+t",
      "shift+w",
      "shift+n",
      "tab",
      "shift+tab",
      "pagedown",
      "pageup",
    ].map((key) => `ctrl+${key}`),
    ...["t", "w", "n", "shift+t", "shift+w", "shift+n", "shift+q"].map((key) => `meta+${key}`),
  ].map(normalize),
);

describe("the app's keys", () => {
  test("no two bindings that act at once share a key", () => {
    expect(collisions(BINDINGS)).toEqual([]);
    expect(collisions(apple)).toEqual([]);
  });

  test("a browser tab gives the page every key the app has there", () => {
    const kept = [...BINDINGS, ...apple].filter(
      (binding) =>
        binding.desktopOnly !== true && chords(binding).some((key) => TAB_KEEPS.has(key)),
    );
    expect(kept).toEqual([]);
  });

  test("a collision is found across scopes that act together, not between ones that never do", () => {
    const anywhere = {
      id: "anywhere",
      hotkey: "ctrl+shift+t",
      scope: "workspace",
      group: "App",
      label: "",
    } as const;
    const thinking = {
      id: "thinking",
      hotkey: "shift+ctrl+t",
      scope: "box",
      group: "Message box",
      label: "",
    } as const;
    expect(collisions([anywhere, thinking])).toEqual(["anywhere and thinking: ctrl+shift+t"]);
    const fold = {
      id: "fold",
      hotkey: "ctrl+o",
      scope: "pane",
      group: "Transcript",
      label: "",
    } as const;
    const send = {
      id: "send",
      hotkey: "enter",
      scope: "box",
      group: "Message box",
      label: "",
    } as const;
    expect(collisions([fold, send])).toEqual([]);
    // A menu takes its own keys first: a chat's key on the same chord does not act there; one of the whole app does.
    const menuKey = {
      id: "menuKey",
      hotkey: "alt+h",
      scope: "menu",
      group: "Message box",
      label: "",
    } as const;
    expect(collisions([{ ...fold, id: "chatKey", hotkey: "alt+h" }, menuKey])).toEqual([]);
    expect(collisions([{ ...anywhere, hotkey: "alt+h" }, menuKey])).toEqual([
      "anywhere and menuKey: alt+h",
    ]);
  });

  test("keys compare by their modifiers whatever the order, and read as keycaps", () => {
    expect(normalize("Shift+Ctrl+O")).toBe(normalize("ctrl+shift+o"));
    expect(normalize("up")).toBe("arrowup");
    expect(keycap({ hotkey: "ctrl+shift+o" })).toBe("Ctrl+Shift+O");
    expect(keycap({ hotkey: "meta+ctrl+bracketleft, meta+ctrl+bracketright" })).toBe(
      "Super+Ctrl+[",
    );
  });

  test("on an Apple device each Ctrl chord is also a ⌘ chord (#2775)", () => {
    expect(withCommand("ctrl+shift+o")).toBe("ctrl+shift+o, meta+shift+o");
    expect(withCommand("ctrl+tab, ctrl+shift+right")).toBe(
      "ctrl+tab, ctrl+shift+right, meta+tab, meta+shift+right",
    );
    // One that holds ⌘ already stays, and a key listed with ⌘ is not listed twice.
    expect(withCommand("meta+ctrl+left, meta+ctrl+right")).toBe("meta+ctrl+left, meta+ctrl+right");
    expect(withCommand("ctrl+k, meta+k")).toBe("ctrl+k, meta+k");
    expect(withCommand("alt+p")).toBe("alt+p");
    // ⌥← moves the caret by a word there.
    expect(appleTable().back.hotkey).toBe("meta+bracketleft");
  });

  test("on an Apple device a keycap shows the ⌘ chord in Apple's signs", () => {
    expect(keycap({ hotkey: withCommand("ctrl+shift+o") }, true)).toBe("⌘⇧O");
    expect(keycap({ hotkey: "meta+ctrl+bracketleft, meta+ctrl+bracketright" }, true)).toBe("⌘⌃[");
    expect(keycap({ hotkey: "alt+p" }, true)).toBe("⌥P");
    expect(keycap({ hotkey: withCommand("ctrl+enter") }, true)).toBe("⌘↩");
  });
});
