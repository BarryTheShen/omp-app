import { expect, test } from "bun:test";
import { type ThreadNames, WorkThreadId } from "@omp-app/contracts";
import { linkPieces, nameThreadIds } from "../src/threadIds";

const known: ThreadNames = new Map([
  ["mx7y5amsdbdvu2", "Backups & [old] `restores`"],
  ["mx772rugka1b7v", "The disk is almost full"],
  ["mx1111aaaa2222", null],
]);

test("a known thread's id, bare or in code, becomes its name, a link to it", () => {
  expect(nameThreadIds("Fixed (thread mx772rugka1b7v).", known)).toBe(
    "Fixed (thread [The disk is almost full](omp-thread:mx772rugka1b7v)).",
  );
  // A name is words, whatever signs are in it; in a table's row too.
  expect(nameThreadIds("| See `mx7y5amsdbdvu2` | yes |", known)).toBe(
    "| See [Backups \\& \\[old\\] \\`restores\\`](omp-thread:mx7y5amsdbdvu2) | yes |",
  );
  // A line that says the name already does not say it twice.
  expect(
    nameThreadIds('Two are left.\n- **"The disk is almost full"** (`mx772rugka1b7v`)', known),
  ).toBe('Two are left.\n- **"The disk is almost full"** ([thread](omp-thread:mx772rugka1b7v))');
  expect(nameThreadIds('Closed `mx772rugka1b7v` ("The disk is almost full").', known)).toBe(
    "Closed [The disk is almost full](omp-thread:mx772rugka1b7v).",
  );
  // Only its id is known: the id, as it was written.
  expect(nameThreadIds("See `mx1111aaaa2222`.", known)).toBe(
    "See [`mx1111aaaa2222`](omp-thread:mx1111aaaa2222).",
  );
});

test("unknown ids, parts of words, paths, code with more in it, links and code blocks stay as written", () => {
  for (const text of [
    "an unknown id mx0000000000aa",
    "xmx7y5amsdbdvu2 and mx7y5amsdbdvu2z",
    "threads/mx7y5amsdbdvu2.files/e1-1.jpg",
    "`mx772rugka1b7v and more`",
    "[about mx7y5amsdbdvu2](https://example.com/)",
    "```\nthread mx7y5amsdbdvu2\n```",
  ]) {
    expect(nameThreadIds(text, known)).toBe(text);
  }
  expect(nameThreadIds("thread mx7y5amsdbdvu2", null)).toBe("thread mx7y5amsdbdvu2");
  // After a code block, ids are named again.
  expect(nameThreadIds("```\nx\n```\nthen mx772rugka1b7v", known)).toBe(
    "```\nx\n```\nthen [The disk is almost full](omp-thread:mx772rugka1b7v)",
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
