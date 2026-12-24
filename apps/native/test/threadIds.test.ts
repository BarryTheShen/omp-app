import { expect, test } from "bun:test";
import { WorkThreadId } from "@omp-app/contracts";
import { linkPieces, linkThreadIds } from "../src/threadIds";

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

test("the pieces of a split thread are links to them, under another name too", () => {
  const at = 1_798_098_509_500;
  const piece = (id: string, title: string, createdAt: number, parent = "mxmain") => ({
    id: WorkThreadId.parse(id),
    title,
    createdAt,
    parent: WorkThreadId.parse(parent),
  });
  const entry = {
    at,
    text: "Split into sub-threads:\n- Free the disk [aipod]\n- Romeo as an exit node",
  };
  const second = piece("mypiece2", "Romeo: exit node, done", at - 3);
  const first = piece("mypiece1", "Free the disk [aipod]", at - 9);
  const others = [
    piece("myolder", "Older piece", at - 3_600_000),
    piece("myelse", "Another thread's", at - 5, "mxother"),
  ];
  expect(linkPieces(entry, "mxmain", [second, ...others, first])).toBe(
    "Split into sub-threads:\n- [Free the disk \\[aipod\\]](omp-thread:mypiece1)\n- [Romeo as an exit node](omp-thread:mypiece2)",
  );
  // One closed long ago is out of the list: the others by their names.
  expect(linkPieces(entry, "mxmain", [first, ...others])).toBe(
    "Split into sub-threads:\n- [Free the disk \\[aipod\\]](omp-thread:mypiece1)\n- Romeo as an exit node",
  );
  expect(linkPieces({ at, text: "- Romeo as an exit node" }, "mxmain", [second])).toBe(
    "- Romeo as an exit node",
  );
});
