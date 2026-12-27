import { describe, expect, test } from "bun:test";
import * as contracts from "../../../packages/contracts/src/core/attached-files";
import { MAX_FILE_BYTES, pastesCopiedFiles } from "../../ui/src/chat/attachedFiles";
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from "../../ui/src/chat/attachments";
import * as markers from "../../ui/src/chat/imageMarkers";
import { keepBothName } from "../../ui/src/panels/files/names";
import { sizeText } from "../../ui/src/panels/files/transfer";
import * as qt from "../qml/attach.mjs";

// What the desktop app's message box sends with a message follows the web app's rules, on the web's own cases and on
// generated ones.

/** A fixed sequence of pseudo-random numbers, so a failure comes back the same. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const pick = <T>(next: () => number, from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;

const NAME_PARTS = ["notes", "lecture 3", "résumé (final)", "50% off?", "#1", "`a`", "\\b", "photo", "x", ".env", "日本"];
const EXTENSIONS = ["", ".pdf", ".txt", ".tar.gz", ".png", "."];
const TEXT_PARTS = [
  "look",
  " ",
  "\n",
  "[Image #1]",
  "[Image #2, 640x480]",
  "[Image #3]",
  "[Image #10]",
  "[Image #0]",
  "[Image #2",
  "see [Image #1, 1x1] here",
  "Attached files (in this chat's local:// folder):",
  "- `local://a.txt` (1 B)",
  "\n\n",
];

describe("what goes with a message, in the web app's rules", () => {
  test("the limits and the picture types", () => {
    expect(qt.MAX_IMAGE_BYTES).toBe(MAX_IMAGE_BYTES);
    expect(qt.MAX_FILE_BYTES).toBe(MAX_FILE_BYTES);
    expect([...new Set(Object.values(qt.PICTURE_TYPES))].sort()).toEqual([...IMAGE_TYPES].sort());
  });

  test("sizes as people read them", () => {
    for (const bytes of [0, 1, 1023, 1024, 1536, 1024 * 1024 - 1, 1024 * 1024, 2.4 * 1024 * 1024, MAX_FILE_BYTES + 1])
      expect(qt.sizeText(bytes)).toBe(sizeText(bytes));
    expect(qt.tooLargeText("big.iso", 150 * 1024 * 1024)).toBe(
      "big.iso is not attached: a file can be up to 100 MB, and this one is 150.0 MB.",
    );
  });

  test("a second copy's name beside a taken one", () => {
    const next = numbers(7);
    for (let round = 0; round < 500; round += 1) {
      const name = pick(next, NAME_PARTS) + pick(next, EXTENSIONS);
      const taken = new Set<string>();
      for (let n = Math.floor(next() * 4); n > 0; n -= 1) taken.add(keepBothName(name, taken));
      expect(qt.keepBothName(name, taken)).toBe(keepBothName(name, taken));
      expect(qt.keepBothName(name, [...taken])).toBe(keepBothName(name, taken));
    }
  });

  test("the files paragraph: written and read back as the web writes and reads it", () => {
    const next = numbers(11);
    for (let round = 0; round < 2000; round += 1) {
      const files = Array.from({ length: Math.floor(next() * 4) }, () => ({
        name: pick(next, NAME_PARTS) + pick(next, EXTENSIONS),
        size: qt.sizeText(Math.floor(next() * 5_000_000)),
      }));
      const text = Array.from({ length: Math.floor(next() * 5) }, () => pick(next, TEXT_PARTS)).join("");
      for (const file of files) expect(qt.localUrl(file.name)).toBe(contracts.localUrl(file.name));
      const message = qt.withAttached(text, files);
      expect(message).toBe(contracts.withAttached(text, files));
      expect(qt.splitAttached(message)).toEqual(contracts.splitAttached(message));
      // Odd messages: cut, joined, with empty parts after.
      for (const odd of [message.slice(0, Math.floor(next() * message.length)), `${message}\n\n`, `x\n${message}`])
        expect(qt.splitAttached(odd)).toEqual(contracts.splitAttached(odd));
    }
  });

  test("pictures named in the text", () => {
    expect(qt.imageMarker(1, { width: 800, height: 600 })).toBe(markers.imageMarker(1, { width: 800, height: 600 }));
    expect(qt.imageMarker(2)).toBe(markers.imageMarker(2));
    const next = numbers(23);
    for (let round = 0; round < 3000; round += 1) {
      const text = Array.from({ length: Math.floor(next() * 8) }, () => pick(next, TEXT_PARTS)).join("");
      const count = Math.floor(next() * 5);
      const gone = 1 + Math.floor(next() * 4);
      expect(qt.markedImages(text)).toEqual(markers.markedImages(text));
      const removal = (n: number) => (n === gone ? null : n > gone ? n - 1 : n);
      expect(qt.renumberImageMarkers(text, removal)).toBe(markers.renumberImageMarkers(text, removal));
      expect(qt.compactImageMarkers(text, count)).toEqual(markers.compactImageMarkers(text, count));
    }
  });

  test("markers go in at the caret as the web box puts them", () => {
    expect(qt.markersAt("", ["[Image #1, 2x2]"])).toBe("[Image #1, 2x2] ");
    expect(qt.markersAt("see", ["[Image #1]", "[Image #2]"])).toBe(" [Image #1] [Image #2] ");
    expect(qt.markersAt("see ", ["[Image #3]"])).toBe("[Image #3] ");
    expect(qt.markersAt("line\n", ["[Image #1]"])).toBe("[Image #1] ");
  });

  test("a paste longer than 50,000 characters goes as a file, but not the box's own words with their pictures", () => {
    const long = "x".repeat(50_001);
    expect(qt.pastesAsFile(long, 0)).toBe(true);
    expect(qt.pastesAsFile(long.slice(1), 0)).toBe(false);
    expect(qt.pastesAsFile(long, 1)).toBe(true);
    expect(qt.pastesAsFile(`[Image #1] ${long}`, 1)).toBe(false);
    expect(qt.pastesAsFile(`[Image #1] ${long}`, 0)).toBe(true);
    expect(qt.pastesCopiedFiles("", "/usr/share/doc\n".repeat(4_000))).toBe(false);
  });

  test("a paste of files a file manager copied, and the paths it names", () => {
    const cases: [string, string][] = [
      ["file:///home/me/notes%20one.txt\r\n", ""],
      ["# copied\nfile:///home/me/a.txt\nfile:///home/me/b.txt", ""],
      ["", "/home/me/notes one.txt"],
      ["", "/home/me/a.txt\n/home/me/b.txt\n"],
      ["", "file:///home/me/a.txt"],
      ["", "Fix the build in /home/me/app"],
      ["", "/home/me/a.txt\nand some words"],
      ["https://example.com/page", "https://example.com/page"],
      ["", ""],
      ["file://localhost/srv/r%C3%A9sum%C3%A9.pdf", "r\u00e9sum\u00e9.pdf"],
    ];
    for (const [uriList, text] of cases) expect(qt.pastesCopiedFiles(uriList, text)).toBe(pastesCopiedFiles(uriList, text));
    expect(qt.copiedPaths("file:///home/me/notes%20one.txt\r\n", "")).toEqual(["/home/me/notes one.txt"]);
    expect(qt.copiedPaths("# copied\nfile:///a.txt\nfile:///b%25.txt", "ignored")).toEqual(["/a.txt", "/b%.txt"]);
    expect(qt.copiedPaths("", "/home/me/a.txt\n/home/me/b.txt\n")).toEqual(["/home/me/a.txt", "/home/me/b.txt"]);
    expect(qt.copiedPaths("file://localhost/srv/r%C3%A9sum%C3%A9.pdf", "")).toEqual(["/srv/résumé.pdf"]);
  });
});
