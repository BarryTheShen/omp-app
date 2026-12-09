import { expect, test } from "bun:test";
import { linkThreadIds } from "../src/threadIds";

const known = new Set(["mx7y5amsdbdvu2", "mx772rugka1b7v"]);

test("a known thread's id, bare or in code, becomes a link to it", () => {
  expect(linkThreadIds("Fixed (thread mx7y5amsdbdvu2).", known)).toBe(
    "Fixed (thread [mx7y5amsdbdvu2](omp-thread:mx7y5amsdbdvu2)).",
  );
  expect(linkThreadIds("See `mx772rugka1b7v`.", known)).toBe(
    "See [`mx772rugka1b7v`](omp-thread:mx772rugka1b7v).",
  );
});

test("unknown ids, parts of words, code with more in it, links and code blocks stay as written", () => {
  for (const text of [
    "an unknown id mx0000000000aa",
    "xmx7y5amsdbdvu2 and mx7y5amsdbdvu2z",
    "`mx772rugka1b7v and more`",
    "[about mx7y5amsdbdvu2](https://example.com/)",
    "```\nthread mx7y5amsdbdvu2\n```",
  ]) {
    expect(linkThreadIds(text, known)).toBe(text);
  }
  expect(linkThreadIds("thread mx7y5amsdbdvu2", null)).toBe("thread mx7y5amsdbdvu2");
  // After a code block, ids link again.
  expect(linkThreadIds("```\nx\n```\nthen mx7y5amsdbdvu2", known)).toBe(
    "```\nx\n```\nthen [mx7y5amsdbdvu2](omp-thread:mx7y5amsdbdvu2)",
  );
});
