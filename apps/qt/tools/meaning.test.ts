import { describe, expect, test } from "bun:test";
import * as web from "../../ui/src/sidebar/meaning";
import * as qt from "../qml/meaning.mjs";

// The desktop app's search by meaning shows a match as the web app's sidebar does: the same part of the passage, the
// same words marked.

const passage =
  "We talked about the release of the iPhone build and the Workbench threads. Later the scroll bar jumped while a reply " +
  "streamed, so the window kept its place by an anchor row. The release notes went out on Tuesday after the nightly check. " +
  "Ελληνικά λόγια και русские слова, 中文的句子 and 日本語のテキスト close the passage.";
const queries = [
  "",
  "a",
  "release",
  "Release notes",
  "scroll bar jumped",
  "anchor row",
  "lease release",
  "nightly check tuesday",
  "русские",
  "中文的句子",
  "nothing like it",
  "(release) [notes] *star*",
  "the the the",
];

describe("a match by meaning as the web app's sidebar shows it", () => {
  test("the part of the passage shown and the words marked", () => {
    for (const query of queries) {
      expect(qt.snippet(passage, query)).toEqual(web.snippet(passage, query));
      expect(qt.snippet("  short\n\npassage  ", query)).toEqual(web.snippet("  short\n\npassage  ", query));
      expect(qt.snippet("x ".repeat(400), query)).toEqual(web.snippet("x ".repeat(400), query));
    }
    expect(qt.MEANING_PAUSE_MS).toBe(web.MEANING_PAUSE_MS);
    expect(qt.SNIPPET_CHARS).toBe(web.SNIPPET_CHARS);
  });

  test("as styled text, the marked words bold and nothing read as markup", () => {
    expect(qt.styled([{ text: "a <b> & ", marked: false }, { text: "word", marked: true }])).toBe("a &lt;b&gt; &amp; <b>word</b>");
  });
});
