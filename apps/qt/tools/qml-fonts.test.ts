import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const QML = join(import.meta.dir, "../qml");

/** Each `Text`, `TextEdit` and `TextInput` of a file: its line, and everything inside its braces. */
function* texts(source: string): Generator<{ line: number; body: string }> {
  for (const found of source.matchAll(/(?<![\w.])(?:Text|TextEdit|TextInput) \{/g)) {
    let depth = 0;
    let end = found.index + found[0].length - 1;
    for (let at = end; at < source.length; at++) {
      if (source[at] === "{") depth++;
      else if (source[at] === "}" && --depth === 0) {
        end = at;
        break;
      }
    }
    yield {
      line: source.slice(0, found.index).split("\n").length,
      body: source.slice(found.index, end),
    };
  }
}

/**
 * A control (`Label`, `Button`) takes the window's font; these three do not, and showed the system's: a failed request's
 * words, a thread's question (2026-12-23). A font given in one value names it there (`MdBlocks.qml`'s `fontOf` does). One
 * that is never seen needs none.
 */
test("every plain text names its face", () => {
  const without = readdirSync(QML)
    .filter((name) => name.endsWith(".qml"))
    .flatMap((name) =>
      [...texts(readFileSync(join(QML, name), "utf8"))]
        .filter(
          ({ body }) =>
            !/font\.family:|\bfont: .*(?:\bfamily:|\.fontOf\()|visible: false/.test(body),
        )
        .map(({ line }) => `${name}:${line}`),
    );
  expect(without).toEqual([]);
});
