import { describe, expect, test } from "bun:test";
import * as files from "../../../packages/contracts/src/core/attached-files";
import * as context from "../../../packages/contracts/src/core/host-context";
import * as mentions from "../../../packages/contracts/src/core/mentions";
import * as attach from "../qml/attach.mjs";
import * as qt from "../qml/sent.mjs";

// A sent message's tags (what was open in a side panel's app, what it mentioned) are read as the web transcript reads
// them: messages written by the contracts' own writers, then cut, joined and bent, read by both.

/** A fixed sequence of pseudo-random numbers, so a failure comes back the same. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const pick = <T>(next: () => number, from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;

const TYPED = ["", "look at this", "line one\n\nline two", "a <b> & \"c\"", "ends with blank\n\n", "[Image #1] here"];
const HOSTS = ["siyuan", "vscode", "zen", "Bad Host", "x".repeat(40)];
const KINDS = ["page", "file", "notebook", "note", "Bad"];
const TITLES = ["Birthday menu", "app.ts", "  padded  ", "", "a \"quoted\" <title> & more", "t".repeat(310)];
const URIS = [
  undefined,
  "https://example.com/a?b=1",
  "src/app.ts#L3-7",
  "notes.ipynb#cell4",
  "notes.ipynb#cell4-L3-7",
  "siyuan://blocks/20261118234433-s84elov",
  "src/one.ts#L5-5",
];
const PARTS = [undefined, "", "selected words", "a </selection> inside", "x".repeat(8001)];

describe("a sent message's tags, as the web transcript reads them", () => {
  test("host contexts written by the lite view, then bent", () => {
    const next = numbers(31);
    for (let round = 0; round < 4000; round += 1) {
      const typed = pick(next, TYPED);
      const ctx = {
        kind: pick(next, KINDS),
        title: pick(next, TITLES),
        uri: pick(next, URIS),
        selection: pick(next, PARTS),
        text: pick(next, PARTS),
      };
      const message = context.withHostContext(typed, pick(next, HOSTS), ctx as context.HostContext);
      for (const odd of [message, message.slice(0, Math.floor(next() * message.length)), `x${message}`, `${message}\n`]) {
        const web = context.splitHostContext(odd);
        expect(qt.splitHostContext(odd)).toEqual(web as never);
        if (web.context !== null) expect(qt.describeHostContext(web.context)).toBe(context.describeHostContext(web.context));
      }
    }
  });

  test("mentions written by an extension, alone and before a host context, and the old SiYuan block", () => {
    const next = numbers(47);
    for (let round = 0; round < 3000; round += 1) {
      const items = Array.from({ length: Math.floor(next() * 3) }, () => ({
        title: pick(next, TITLES),
        uri: pick(next, URIS),
        content: pick(next, ["page text", "has </mention> in it", "", "# heading\nbody"]),
      }));
      const source = pick(next, HOSTS);
      let message = mentions.withMentions(pick(next, TYPED), source, pick(next, ["", "Pages the person mentioned:"]), items);
      if (next() < 0.5) message = context.withHostContext(message, "siyuan", { kind: "page", title: "Open page" });
      for (const odd of [message, message.slice(0, Math.floor(next() * message.length))])
        expect(qt.splitHostContext(odd)).toEqual(context.splitHostContext(odd) as never);
    }
    const legacy =
      'what I typed\n\n<siyuan-context>\n### SiYuan page "Birthday menu" (id 20261118234433-s84elov)\nbody\n</siyuan-context>';
    expect(qt.splitMentions(legacy)).toEqual(mentions.splitMentions(legacy) as never);
    expect(qt.splitMentions(legacy).mentions?.items[0]?.uri).toBe("siyuan://blocks/20261118234433-s84elov");
  });

  test("where a file's or notebook's uri points, and the tag's words", () => {
    for (const uri of URIS.filter((one) => one !== undefined)) {
      expect(qt.hostContextPlace(uri)).toEqual(context.hostContextPlace(uri) as never);
    }
    expect(qt.describeHostContext({ kind: "file", title: "app.ts", uri: "src/app.ts#L3-7" })).toBe("Lines 3–7 of app.ts");
    expect(qt.describeHostContext({ kind: "page", title: "Docs", selection: "x" })).toBe("A selection on Docs");
  });

  test("a waiting message in one line: its words and its files' names, without what an app sent with it", () => {
    const sent = [
      { name: "a b.txt", size: "1.2 KB" },
      { name: "b.pdf", size: "3 MB" },
    ];
    const looking = { kind: "file", title: "app.ts", uri: "/w/app.ts" } as context.HostContext;
    for (const message of [
      "just words",
      "",
      files.withAttached("see these", sent),
      files.withAttached("", sent.slice(1)),
      context.withHostContext("Fix this", "vscode", looking),
      context.withHostContext(files.withAttached("Fix this", sent), "vscode", looking),
    ])
      expect(qt.sentSummary(message, attach.splitAttached)).toBe(files.attachedSummary(message));
  });

  test("a sent message reads as its typed text, its tags and its files", () => {
    const typed = attach.withAttached("look", [{ name: "notes.txt", size: "1 KB" }]);
    const message = context.withHostContext(typed, "zen", { kind: "page", title: "Example", uri: "https://example.com" });
    const read = qt.readSent(message, attach.splitAttached);
    expect(read.text).toBe("look");
    expect(read.files).toEqual([{ name: "notes.txt", size: "1 KB" }]);
    expect(read.context?.host).toBe("zen");
    expect(read.mentions).toBeNull();
  });
});
