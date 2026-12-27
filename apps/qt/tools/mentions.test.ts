import { describe, expect, test } from "bun:test";
import * as web from "../../ui/src/chat/mentionLabels";
import * as qt from "../qml/mentions.mjs";

// The desktop app's boxes show an extension's mention as its label and send it as its link, as the web's box does.
const TEXTS = [
  "plan the @[Birthday menu](siyuan:20261118234433-s84elov) for Sunday",
  "@[Menu](siyuan:1) @[Menu 2](siyuan:2)",
  "two of one: @[a](x:1) and @[a](x:1)",
  "a link that is none: [Menu](https://example.com), @[a\nb](x:1), @[c](not a link)",
  "@[计划](siyuan:3)明天",
  "$& and @[price $1](shop:$1)",
  "",
];

describe("an extension's mention in a box", () => {
  test("shows as its label, with the caret on the same text, as on the web", () => {
    for (const text of TEXTS)
      for (let caret = 0; caret <= text.length; caret += 1) {
        const kept = new Map<string, string>();
        const shown = web.shortenMentions(text, caret, kept);
        expect(qt.shortenMentions(text, caret)).toEqual({
          ...shown,
          links: Object.fromEntries(kept),
        });
      }
  });

  test("goes out as its link, and only while its label is whole", () => {
    const boxes = [
      ...TEXTS,
      "@Menu and @Menu 2, then @Menus",
      "@Menu\n@Menu 2.",
      "x@Menu",
      "@Birthday menu, @Birthday",
      "@计划 and @计划表",
    ];
    const kept = new Map<string, string>();
    for (const text of TEXTS) web.shortenMentions(text, 0, kept);
    kept.delete("@price $1");
    for (const box of boxes)
      expect(qt.expandMentions(box, Object.fromEntries(kept))).toBe(web.expandMentions(box, kept));
    // A link's own `$1` is text.
    const priced = qt.shortenMentions("@[price $1](shop:$1) now", 0);
    expect(qt.expandMentions(priced.text, priced.links)).toBe("@[price $1](shop:$1) now");
  });
});
