import { describe, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { EntryId, SessionFilePath } from "@omp-app/contracts";
import { isJsonObject } from "./parser";
import { SessionFileStore } from "./store";
import {
  IMAGE_BLOB_MAX_BYTES,
  indexSessionFile,
  OUTPUT_CUT_BYTES,
  readEntryOutput,
  readEntryWindow,
} from "./window";

const WORKTREE_DATA = path.resolve(import.meta.dir, "../../../../../../.data");

async function makeTempRoot(): Promise<string> {
  await mkdir(WORKTREE_DATA, { recursive: true });
  return mkdtemp(path.join(WORKTREE_DATA, "session-window-"));
}

function header(id: string): string {
  return JSON.stringify({
    type: "session",
    version: 3,
    id,
    timestamp: "2026-10-04T12:00:00.000Z",
    cwd: "/work",
  });
}

function message(id: string, parentId: string | null, text: string): string {
  return JSON.stringify({
    type: "message",
    id,
    parentId,
    timestamp: "2026-10-04T12:00:00.000Z",
    message: { role: "user", content: [{ type: "text", text }] },
  });
}

/** A session of user messages, each the child of the one before: u1, u2, … */
function chain(texts: readonly string[]): string {
  const messages = texts.map((text, index) =>
    message(`u${index + 1}`, index === 0 ? null : `u${index}`, text),
  );
  return `${[header("maintained"), ...messages].join("\n")}\n`;
}
function compaction(id: string, parentId: string, firstKeptEntryId: string): string {
  return JSON.stringify({
    type: "compaction",
    id,
    parentId,
    summary: "Keep the current goal.",
    shortSummary: "Keep the goal.",
    firstKeptEntryId,
    tokensBefore: 120_000,
    tokensAfter: 28_000,
    method: "remote",
    timestamp: "2026-10-04T12:00:00.000Z",
  });
}

function toolResult(id: string, parentId: string | null, text: string): string {
  return JSON.stringify({
    type: "message",
    id,
    parentId,
    timestamp: "2026-10-04T12:00:00.000Z",
    message: {
      role: "toolResult",
      toolCallId: `call-${id}`,
      toolName: "bash",
      content: [{ type: "text", text }],
      isError: false,
    },
  });
}

function ids(entries: readonly Record<string, unknown>[]): unknown[] {
  return entries.map((entry) => entry.id);
}

/** One named field of an entry's message, read after a runtime check. */
function messageField(entry: Record<string, unknown> | undefined, field: string): unknown {
  const body = entry?.message;
  return isJsonObject(body) ? body[field] : undefined;
}

/** The text of an entry's first content part, or "" when it has none. */
function textOf(entry: Record<string, unknown> | undefined): string {
  const parts = messageField(entry, "content");
  const part: unknown = Array.isArray(parts) ? parts[0] : undefined;
  if (!isJsonObject(part)) return "";
  return typeof part.text === "string" ? part.text : "";
}

describe("session entry windows", () => {
  test("walks the branch from the leaf, not from the file's last line", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "branches.jsonl");
      await writeFile(
        file,
        `${[
          header("s"),
          message("r1", null, "root"),
          message("a2", "r1", "branch A"),
          message("c4", "a2", "branch A leaf"),
          message("b3", "r1", "branch B, written last"),
        ].join("\n")}\n`,
        "utf8",
      );

      const latest = await readEntryWindow(file, {});
      expect(latest.leafId).toBe(EntryId.parse("b3"));
      expect(ids(latest.entries)).toEqual(["r1", "b3"]);

      const branch = await readEntryWindow(file, { leafId: EntryId.parse("c4") });
      expect(branch.leafId).toBe(EntryId.parse("c4"));
      expect(branch.fileLastId).toBe(EntryId.parse("b3"));
      expect(ids(branch.entries)).toEqual(["r1", "a2", "c4"]);
      expect(branch.hasOlder).toBe(false);
      expect(branch.oldestId).toBe(EntryId.parse("r1"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("goes on from where omp is after an entry written beside its branch, not from that entry", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "beside.jsonl");
      // omp writes what a title cost under the entry the title was asked at, after the reply that came meanwhile.
      const cost = (id: string, activeLeafId: string | null): string =>
        JSON.stringify({ type: "model_usage", id, parentId: "u1", purpose: "title", activeLeafId });
      const lines = [header("s"), message("u1", null, "asked"), message("a1", "u1", "answered")];
      const write = (...more: string[]) => writeFile(file, `${[...lines, ...more].join("\n")}\n`);

      await write(cost("c1", "a1"));
      const latest = await readEntryWindow(file, {});
      expect(latest).toMatchObject({ leafId: "a1", fileLastId: "c1" });
      expect(ids(latest.entries)).toEqual(["u1", "a1"]);
      // A device that has the reply is told there is nothing after it, and the leaf omp names reads the same.
      expect(await readEntryWindow(file, { since: EntryId.parse("a1") })).toMatchObject({
        since: "found",
        entries: [],
      });
      const named = await readEntryWindow(file, {
        leafId: EntryId.parse("a1"),
        since: EntryId.parse("u1"),
      });
      expect(named.since).toBe("found");
      expect(ids(named.entries)).toEqual(["a1"]);
      // Older windows go through the file's index, which says the same.
      expect((await indexSessionFile(file)).leafId).toBe(EntryId.parse("a1"));
      const older = await readEntryWindow(file, { before: EntryId.parse("a1") });
      expect(ids(older.entries)).toEqual(["u1"]);

      // The next message goes on from the reply.
      await write(cost("c1", "a1"), message("u2", "a1", "asked again"));
      expect(ids((await readEntryWindow(file, {})).entries)).toEqual(["u1", "a1", "u2"]);
      expect((await indexSessionFile(file)).leafId).toBe(EntryId.parse("u2"));

      // omp was at no entry (the chat rewound to its start), or at one it has taken back since: then the last entry that
      // names itself is where it goes on.
      await write(cost("c2", null));
      expect(await readEntryWindow(file, {})).toMatchObject({ leafId: null, entries: [] });
      await write(cost("c3", "gone"));
      expect(ids((await readEntryWindow(file, {})).entries)).toEqual(["u1", "a1"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("walks through compaction entries as part of the branch", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "compaction.jsonl");
      await writeFile(
        file,
        `${[
          header("compaction"),
          message("u1", null, "root"),
          message("a2", "u1", "before compact"),
          compaction("c3", "a2", "u4"),
          message("u4", "c3", "after compact"),
        ].join("\n")}\n`,
        "utf8",
      );

      const page = await readEntryWindow(file, {});
      expect(page.leafId).toBe(EntryId.parse("u4"));
      expect(ids(page.entries)).toEqual(["u1", "a2", "c3", "u4"]);
      expect(page.hasOlder).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reads an entry that crosses a reverse-scan chunk boundary", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "chunk-boundary.jsonl");
      const text = "x".repeat(1024 * 1024 + 100);
      await writeFile(
        file,
        `${[header("chunk-boundary"), message("u1", null, text)].join("\n")}\n`,
        "utf8",
      );

      const page = await readEntryWindow(file, {});
      expect(ids(page.entries)).toEqual(["u1"]);
      expect(textOf(page.entries[0])).toBe(text);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("fills the byte budget newest first and pages older entries by id", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "chain.jsonl");
      const names = Array.from({ length: 10 }, (_, index) => `e${index}`);
      const lines = [header("chain")];
      names.forEach((name, index) => {
        lines.push(
          message(name, index === 0 ? null : (names[index - 1] ?? null), "x".repeat(1000)),
        );
      });
      await writeFile(file, `${lines.join("\n")}\n`, "utf8");

      const pages: unknown[][] = [];
      let page = await readEntryWindow(file, { byteBudget: 3500 });
      const explicitLatest = await readEntryWindow(file, {
        leafId: EntryId.parse("e9"),
        byteBudget: 3500,
      });
      expect(explicitLatest).toEqual(page);
      pages.push(ids(page.entries));
      while (page.hasOlder) {
        page = await readEntryWindow(file, {
          byteBudget: 3500,
          before: page.oldestId ?? undefined,
        });
        pages.push(ids(page.entries));
      }
      expect(pages.length).toBeGreaterThan(1);
      expect(pages[0]).toEqual(["e7", "e8", "e9"]);
      expect(pages.reverse().flat()).toEqual(names);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("with since, brings only the entries after the reader's newest kept entry, none when nothing is new", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "since.jsonl");
      await writeFile(file, chain(["one", "two", "three", "four", "five"]), "utf8");

      const newer = await readEntryWindow(file, { since: EntryId.parse("u3") });
      expect(ids(newer.entries)).toEqual(["u4", "u5"]);
      expect(newer.since).toBe("found");
      expect(newer.hasOlder).toBe(true);
      expect(newer.oldestId).toBe(EntryId.parse("u4"));

      const none = await readEntryWindow(file, { since: EntryId.parse("u5") });
      expect(none.entries).toEqual([]);
      expect(none.since).toBe("found");

      expect((await readEntryWindow(file, {})).since).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("with since past the budget or off the branch, brings the usual window and says so", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "since-missing.jsonl");
      const names = Array.from({ length: 10 }, (_, index) => `e${index}`);
      const lines = [header("since-missing")];
      names.forEach((name, index) => {
        lines.push(
          message(name, index === 0 ? null : (names[index - 1] ?? null), "x".repeat(1000)),
        );
      });
      await writeFile(file, `${lines.join("\n")}\n`, "utf8");

      const tooFar = await readEntryWindow(file, { byteBudget: 3500, since: EntryId.parse("e2") });
      expect(tooFar.since).toBe("missing");
      expect(ids(tooFar.entries)).toEqual(["e7", "e8", "e9"]);

      await appendFile(file, `${message("side", "e4", "another branch, written last")}\n`, "utf8");
      const offBranch = await readEntryWindow(file, { since: EntryId.parse("e8") });
      expect(offBranch.since).toBe("missing");
      expect(ids(offBranch.entries)).toEqual(["e0", "e1", "e2", "e3", "e4", "side"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("counts the branch's entries older than a window read before an entry, only when asked", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "count.jsonl");
      const names = Array.from({ length: 10 }, (_, index) => `e${index}`);
      const lines = [header("count")];
      names.forEach((name, index) => {
        lines.push(
          message(name, index === 0 ? null : (names[index - 1] ?? null), "x".repeat(1000)),
        );
      });
      await writeFile(file, `${lines.join("\n")}\n`, "utf8");

      const before = EntryId.parse("e7");
      const counted = await readEntryWindow(file, { byteBudget: 3500, before, countOlder: true });
      expect(ids(counted.entries)).toEqual(["e4", "e5", "e6"]);
      expect(counted.olderEntries).toBe(4);
      // Not asked: the window says nothing more, as a page from before the count expects.
      const plain = await readEntryWindow(file, { byteBudget: 3500, before });
      expect(plain).not.toHaveProperty("olderEntries");
      expect(plain.entries).toEqual(counted.entries);
      // The last window back: none older.
      const last = await readEntryWindow(file, {
        byteBudget: 3500,
        before: EntryId.parse("e1"),
        countOlder: true,
      });
      expect(ids(last.entries)).toEqual(["e0"]);
      expect(last.olderEntries).toBe(0);
      expect(last.hasOlder).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reads the window before one just read from where that one ended, before the file is indexed", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "edge.jsonl");
      const text = "x".repeat(1000);
      const names = Array.from({ length: 10 }, (_, index) => `e${index}`);
      const lines = [header("edge")];
      names.forEach((name, index) => {
        lines.push(message(name, index === 0 ? null : (names[index - 1] ?? null), text));
        // A branch left behind, between the lines of the one read.
        if (index === 5) lines.push(message("other", "e2", text), message("other2", "other", text));
      });
      await writeFile(file, `${lines.join("\n")}\n`, "utf8");

      const newest = await readEntryWindow(file, { byteBudget: 3500 });
      expect(ids(newest.entries)).toEqual(["e7", "e8", "e9"]);
      // What came since moves nothing before it, and the answer names where the chat goes on now.
      await appendFile(file, `${message("e10", "e9", text)}\n`);
      const before = newest.oldestId ?? undefined;
      const older = await readEntryWindow(file, { byteBudget: 3500, before, countOlder: true });
      expect(ids(older.entries)).toEqual(["e4", "e5", "e6"]);
      expect([older.leafId, older.fileLastId, older.oldestId, older.hasOlder]).toEqual([
        EntryId.parse("e10"),
        EntryId.parse("e10"),
        EntryId.parse("e4"),
        true,
      ]);
      // Counting what is older takes the index, which nothing has made yet; once it is there, the same window has it.
      expect(older).not.toHaveProperty("olderEntries");
      await indexSessionFile(file);
      const counted = await readEntryWindow(file, { byteBudget: 3500, before, countOlder: true });
      expect(counted).toEqual({ ...older, olderEntries: 4 });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("finds the window before one just read after omp rewrote the file in place", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "moved.jsonl");
      const texts = Array.from({ length: 10 }, () => "x".repeat(1000));
      await writeFile(file, chain(texts), "utf8");
      const newest = await readEntryWindow(file, { byteBudget: 3500 });
      expect(ids(newest.entries)).toEqual(["u8", "u9", "u10"]);
      // Every line after the first entry's moves.
      await writeFile(file, chain(["longer than before", ...texts.slice(1), "new"]), "utf8");
      expect(textOf(await readEntryOutput(file, EntryId.parse("u9")))).toBe(texts[8] ?? "");
      const older = await readEntryWindow(file, {
        byteBudget: 3500,
        before: newest.oldestId ?? undefined,
      });
      expect(ids(older.entries)).toEqual(["u5", "u6", "u7"]);
      const first = await readEntryWindow(file, { before: older.oldestId ?? undefined });
      expect(ids(first.entries)).toEqual(["u1", "u2", "u3", "u4"]);
      expect(first.hasOlder).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("pages back through entries in each shape omp writes, past lines longer than a scan chunk, and only along entries", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "orders.jsonl");
      const at = "2026-10-04T12:00:00.000Z";
      const lines = [
        header("orders"),
        message("o1", null, "first"),
        // omp writes type, id and parentId first; a line in another order is read whole.
        JSON.stringify({
          id: "o2",
          parentId: "o1",
          type: "message",
          timestamp: at,
          message: { role: "user", content: [{ type: "text", text: "second" }] },
        }),
        // A tool's output past the scanner's 1 MB chunks, and a line of the session's own that no branch holds.
        toolResult("o3", "o2", "y".repeat(2_500_000)),
        JSON.stringify({ type: "title", id: "t1", parentId: "o3", title: "Named" }),
        // A custom entry as omp 18.12 writes it: its id after its data, which has ids of its own, then a runtime.
        JSON.stringify({
          type: "custom",
          customType: "tool_execution_start",
          data: { id: "inner", parentId: "o1", timestamp: at },
          id: "o4",
          parentId: "o3",
          timestamp: at,
          runtime: { version: "18.12.1" },
        }),
        message("o5", "o4", "fifth"),
        // Ids only inside its data: its end reads like an entry's, but it is none, so the file still ends at o5.
        JSON.stringify({
          type: "custom",
          customType: "note",
          data: { name: "n", id: "n1", parentId: "o5", timestamp: at },
        }),
      ];
      await writeFile(file, `${lines.join("\n")}\n`, "utf8");

      const seen: unknown[] = [];
      let page = await readEntryWindow(file, { byteBudget: 1 });
      seen.unshift(...ids(page.entries));
      while (page.hasOlder) {
        page = await readEntryWindow(file, { byteBudget: 1, before: page.oldestId ?? undefined });
        expect(page.fileLastId).toBe(EntryId.parse("o5"));
        seen.unshift(...ids(page.entries));
      }
      // o4, omp's own record, stays out of the windows (no client draws it); the walk still goes through it to o3.
      expect(seen).toEqual(["o1", "o2", "o3", "o5"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("pages near the start of a middle leaf's branch like the index path", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "near-start.jsonl");
      const names = Array.from({ length: 201 }, (_, index) => `e${index}`);
      const lines = [header("near-start")];
      names.forEach((name, index) => {
        lines.push(message(name, index === 0 ? null : (names[index - 1] ?? null), name));
      });
      await writeFile(file, `${lines.join("\n")}\n`, "utf8");

      const leafId = EntryId.parse("e100");
      const before = EntryId.parse("e2");
      const page = await readEntryWindow(file, { leafId, before });
      const expected = [
        await readEntryOutput(file, EntryId.parse("e0")),
        await readEntryOutput(file, EntryId.parse("e1")),
      ];

      expect(page.entries).toEqual(expected);
      expect(page.leafId).toBe(leafId);
      expect(page.fileLastId).toBe(EntryId.parse("e200"));
      expect(page.oldestId).toBe(EntryId.parse("e0"));
      expect(page.hasOlder).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("always includes the newest entry, even when it alone is over the budget", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "one.jsonl");
      await writeFile(
        file,
        `${[
          header("one"),
          message("u1", null, "older"),
          message("u2", "u1", "y".repeat(5000)),
        ].join("\n")}\n`,
        "utf8",
      );
      const page = await readEntryWindow(file, { byteBudget: 1024 });
      expect(ids(page.entries)).toEqual(["u2"]);
      expect(page.hasOlder).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("shortens a long tool or bash output, marks the cut, and reads the full text back", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "outputs.jsonl");
      const longOutput = `HEAD-${"y".repeat(200_000)}-TAIL`;
      const longUserText = "u".repeat(100_000);
      const bash = JSON.stringify({
        type: "message",
        id: "b3",
        parentId: "t2",
        timestamp: "2026-10-04T12:00:00.000Z",
        message: { role: "bashExecution", command: "ls", output: longOutput, exitCode: 0 },
      });
      await writeFile(
        file,
        `${[
          header("outputs"),
          message("u1", null, longUserText),
          toolResult("t2", "u1", longOutput),
          bash,
        ].join("\n")}\n`,
        "utf8",
      );

      const page = await readEntryWindow(file, {});
      const user = page.entries.find((entry) => entry.id === "u1");
      expect(textOf(user)).toBe(longUserText);
      expect(messageField(user, "outputCut")).toBeUndefined();

      const result = page.entries.find((entry) => entry.id === "t2");
      expect(messageField(result, "outputCut")).toEqual({
        shownBytes: 64 * 1024,
        totalBytes: Buffer.byteLength(longOutput, "utf8"),
      });
      const shortened = textOf(result);
      expect(shortened.startsWith("HEAD-")).toBe(true);
      expect(shortened.endsWith("-TAIL")).toBe(true);
      expect(shortened).toContain("bytes left out");
      expect(shortened.length).toBeLessThan(OUTPUT_CUT_BYTES + 256);

      const cutBash = page.entries.find((entry) => entry.id === "b3");
      expect(messageField(cutBash, "outputCut")).toBeDefined();
      expect(String(messageField(cutBash, "output"))).toContain("bytes left out");

      const full = await readEntryOutput(file, EntryId.parse("t2"));
      expect(textOf(full)).toBe(longOutput);
      expect(messageField(full, "outputCut")).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("cuts a reply's long thinking to its start when asked, keeps short thinking and replies whole, and the whole entry stays readable", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "thinking.jsonl");
      const long = `START-${"t".repeat(5_000)}-END`;
      const reply = (id: string, parentId: string, thinking: string) =>
        JSON.stringify({
          type: "message",
          id,
          parentId,
          timestamp: "2026-10-04T12:00:00.000Z",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking },
              { type: "text", text: "the answer" },
            ],
          },
        });
      await writeFile(
        file,
        `${[header("thinking"), message("u1", null, "why?"), reply("a1", "u1", long), reply("a2", "a1", "short")].join("\n")}\n`,
        "utf8",
      );
      const parts = (entries: readonly Record<string, unknown>[], id: string) =>
        messageField(
          entries.find((entry) => entry.id === id),
          "content",
        ) as Record<string, unknown>[];

      const cut = await readEntryWindow(file, { thinkingBytes: 256 });
      expect(parts(cut.entries, "a1")).toEqual([
        { type: "thinking", thinking: long.slice(0, 256), thinkingCut: true },
        { type: "text", text: "the answer" },
      ]);
      expect(parts(cut.entries, "a2")[0]).toEqual({ type: "thinking", thinking: "short" });

      const whole = await readEntryWindow(file, {});
      expect(parts(whole.entries, "a1")[0]).toEqual({ type: "thinking", thinking: long });
      const read = await readEntryOutput(file, EntryId.parse("a1"));
      expect(parts([read], "a1")[0]).toEqual({ type: "thinking", thinking: long });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("leaves out the details only an opened card draws when asked, marks the result, and the whole entry keeps them", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "details.jsonl");
      const phases = [{ name: "Build", tasks: [{ content: "ship it", status: "pending" }] }];
      const result = (
        id: string,
        parentId: string,
        toolName: string,
        details: Record<string, unknown>,
      ) =>
        JSON.stringify({
          type: "message",
          id,
          parentId,
          timestamp: "2026-10-04T12:00:00.000Z",
          message: {
            role: "toolResult",
            toolCallId: `call-${id}`,
            toolName,
            content: [{ type: "text", text: "ok" }],
            details,
            isError: false,
            timestamp: 1,
          },
        });
      await writeFile(
        file,
        `${[
          header("details"),
          message("u1", null, "go"),
          result("r1", "u1", "todo", { phases }),
          result("r2", "r1", "edit", { diff: "+a\n-b", perFileResults: [{ path: "x" }] }),
          result("r3", "r2", "bash", { exitCode: 0 }),
        ].join("\n")}\n`,
        "utf8",
      );
      const byId = (entries: readonly Record<string, unknown>[], id: string) =>
        entries.find((entry) => entry.id === id);

      const cut = await readEntryWindow(file, { detailsCut: true });
      expect(messageField(byId(cut.entries, "r1"), "details")).toEqual({});
      expect(messageField(byId(cut.entries, "r1"), "detailsCut")).toBe(true);
      // An edit's diff stays: its closed line counts the lines it added and removed.
      expect(messageField(byId(cut.entries, "r2"), "details")).toEqual({ diff: "+a\n-b" });
      expect(messageField(byId(cut.entries, "r2"), "detailsCut")).toBe(true);
      expect(messageField(byId(cut.entries, "r3"), "details")).toEqual({ exitCode: 0 });
      expect(messageField(byId(cut.entries, "r3"), "detailsCut")).toBeUndefined();

      const whole = await readEntryWindow(file, {});
      expect(messageField(byId(whole.entries, "r1"), "details")).toEqual({ phases });
      expect(messageField(byId(whole.entries, "r1"), "detailsCut")).toBeUndefined();
      const read = await readEntryOutput(file, EntryId.parse("r1"));
      expect(messageField(read, "details")).toEqual({ phases });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("light, brings steps as their closed lines show them and leaves out what no row draws, pages by the same ids, and the whole entries stay readable", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "light.jsonl");
      const line = (entry: Record<string, unknown>) =>
        JSON.stringify({ timestamp: "2026-10-04T12:00:00.000Z", ...entry });
      const output = `OUTPUT ${"o".repeat(3_000)}`;
      const command = `run ${"c".repeat(3_000)} END`;
      await writeFile(
        file,
        `${[
          header("light"),
          message("u1", null, "go"),
          line({
            type: "custom",
            customType: "tool_execution_start",
            data: {},
            id: "c1",
            parentId: "u1",
          }),
          line({
            type: "message",
            id: "a1",
            parentId: "c1",
            message: {
              role: "assistant",
              content: [
                { type: "thinking", thinking: "THOUGHT" },
                { type: "text", text: "Running it." },
                { type: "toolCall", id: "call-r1", name: "bash", arguments: { command } },
              ],
              usage: { input: 1 },
              stopReason: "toolUse",
              timestamp: 1,
            },
          }),
          toolResult("r1", "a1", output),
          line({ type: "model_usage", id: "m1", parentId: "r1", usage: {} }),
          line({
            type: "custom_message",
            customType: "todo-nudge",
            content: "HIDDEN NOTICE",
            display: false,
            id: "n1",
            parentId: "m1",
          }),
          message("u2", "n1", "thanks"),
        ].join("\n")}\n`,
        "utf8",
      );

      const light = await readEntryWindow(file, { light: true });
      expect(ids(light.entries)).toEqual(["u1", "a1", "r1", "u2"]);
      const said = JSON.stringify(light.entries);
      for (const left of ["THOUGHT", "OUTPUT", "END", "HIDDEN NOTICE", "usage"])
        expect(said).not.toContain(left);
      expect(said).toContain("Running it.");
      expect(messageField(light.entries[2], "outputCut")).toBe(true);

      // The first window by its end, the next one back through the index: nothing twice, nothing missed.
      const first = await readEntryWindow(file, { light: true, byteBudget: 200 });
      expect([ids(first.entries), first.hasOlder]).toEqual([["u2"], true]);
      const older = await readEntryWindow(file, {
        light: true,
        before: EntryId.parse("u2"),
        countOlder: true,
      });
      expect(older.entries).toEqual(light.entries.slice(0, 3));
      expect([older.hasOlder, older.olderEntries]).toEqual([false, 0]);

      const whole = await readEntryOutput(file, EntryId.parse("r1"));
      expect(textOf(whole)).toBe(output);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("cuts outputs to the asked size, head and tail, and leaves them whole by default", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "asked.jsonl");
      const output = `HEAD-${"y".repeat(10_000)}-TAIL`;
      await writeFile(
        file,
        `${[header("asked"), message("u1", null, "go"), toolResult("t2", "u1", output)].join("\n")}\n`,
        "utf8",
      );

      const whole = await readEntryWindow(file, {});
      expect(textOf(whole.entries.find((entry) => entry.id === "t2"))).toBe(output);

      const lean = await readEntryWindow(file, { outputBytes: 2048 });
      const result = lean.entries.find((entry) => entry.id === "t2");
      expect(messageField(result, "outputCut")).toEqual({
        shownBytes: 2048,
        totalBytes: Buffer.byteLength(output, "utf8"),
      });
      const shortened = textOf(result);
      expect(shortened.startsWith("HEAD-")).toBe(true);
      expect(shortened.endsWith("-TAIL")).toBe(true);
      expect(shortened.length).toBeLessThan(2048 + 128);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("leaves out what no card draws and keeps what one does; the whole entry is still readable", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "unread.jsonl");
      const at = "2026-10-04T12:00:00.000Z";
      const heavy = "z".repeat(20_000);
      const lines = [
        header("unread"),
        message("u1", null, "go"),
        JSON.stringify({
          type: "message",
          id: "a2",
          parentId: "u1",
          timestamp: at,
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "plan", thinkingSignature: heavy },
              { type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } },
            ],
            usage: { input: 1, output: 2 },
            inputTransformations: [heavy],
            requestControls: { body: heavy },
            contextSnapshot: { messages: heavy },
          },
        }),
        JSON.stringify({
          type: "message",
          id: "t3",
          parentId: "a2",
          timestamp: at,
          message: {
            role: "toolResult",
            toolCallId: "c1",
            toolName: "bash",
            content: [{ type: "text", text: "a.txt" }],
            details: {
              trace: { units: heavy },
              changes: [{ tool: "write", args: { content: heavy } }],
              cwd: "/work",
              wallTimeMs: 3,
            },
          },
        }),
        JSON.stringify({
          type: "message",
          id: "t4",
          parentId: "t3",
          timestamp: at,
          message: {
            role: "toolResult",
            toolCallId: "c2",
            toolName: "edit",
            content: [{ type: "text", text: "edited" }],
            details: {
              diff: "-a\n+b",
              perFileResults: [{ path: "a.txt" }],
              oldText: heavy,
              newText: heavy,
            },
          },
        }),
        JSON.stringify({
          type: "compaction",
          id: "k5",
          parentId: "t4",
          timestamp: at,
          summary: "what happened",
          shortSummary: "short",
          tokensBefore: 1000,
          details: { readFiles: heavy },
          preserveData: { kept: heavy },
        }),
        // An eval cell's browser steps (each with its whole script) and a command card's long argument.
        JSON.stringify({
          type: "message",
          id: "t7",
          parentId: "k5",
          timestamp: at,
          message: {
            role: "toolResult",
            toolCallId: "c4",
            toolName: "eval",
            content: [{ type: "text", text: "ok" }],
            details: {
              cells: [{ index: 0, output: "ok", statusEvents: [{ op: "browser", detail: heavy }] }],
            },
          },
        }),
        JSON.stringify({
          type: "message",
          id: "t8",
          parentId: "t7",
          timestamp: at,
          message: {
            role: "toolResult",
            toolCallId: "c5",
            toolName: "bash",
            content: [{ type: "text", text: "wrote" }],
            details: {
              toolCommands: [
                {
                  tool: "write",
                  mode: "execute",
                  exitCode: 0,
                  args: { path: "a.txt", content: "y".repeat(100_000) },
                  inner: { content: [{ type: "text", text: "x".repeat(100_000) }] },
                },
              ],
            },
          },
        }),
        // A background job's result: omp's own record, which no client draws.
        JSON.stringify({
          type: "custom",
          customType: "job_result",
          id: "j6",
          parentId: "t8",
          timestamp: at,
          data: {
            toolCallId: "c3",
            toolName: "bash",
            result: {
              content: [{ type: "text", text: "done" }],
              details: { changes: [{ tool: "write", args: { content: heavy } }], cwd: "/work" },
            },
          },
        }),
      ];
      await writeFile(file, `${lines.join("\n")}\n`, "utf8");

      const page = await readEntryWindow(file, {});
      const byId = (id: string) =>
        page.entries.find((entry) => entry.id === id) as Record<string, unknown>;
      const assistant = byId("a2").message as Record<string, unknown>;
      expect(assistant.content).toEqual([
        { type: "thinking", thinking: "plan" },
        { type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } },
      ]);
      expect(assistant.usage).toEqual({ input: 1, output: 2 });
      expect(Object.keys(assistant)).not.toContain("inputTransformations");
      expect(Object.keys(assistant)).not.toContain("requestControls");
      expect(Object.keys(assistant)).not.toContain("contextSnapshot");
      expect(messageField(byId("t3"), "details")).toEqual({ cwd: "/work", wallTimeMs: 3 });
      expect(textOf(byId("t3"))).toBe("a.txt");
      expect(messageField(byId("t4"), "details")).toEqual({
        diff: "-a\n+b",
        perFileResults: [{ path: "a.txt" }],
      });
      const compaction = byId("k5");
      expect([compaction.summary, compaction.shortSummary, compaction.tokensBefore]).toEqual([
        "what happened",
        "short",
        1000,
      ]);
      expect(Object.keys(compaction)).not.toContain("details");
      expect(Object.keys(compaction)).not.toContain("preserveData");
      expect(messageField(byId("t7"), "details")).toEqual({ cells: [{ index: 0, output: "ok" }] });
      const card = (
        messageField(byId("t8"), "details") as {
          toolCommands: {
            args: { path: string; content: string };
            inner: { content: { text: string }[] };
          }[];
        }
      ).toolCommands[0];
      expect(card?.args.path).toBe("a.txt");
      expect(card?.inner.content[0]?.text).toContain("bytes left out");
      expect(card?.args.content).toContain("bytes left out");
      expect(Buffer.byteLength(card?.args.content ?? "", "utf8")).toBeLessThan(
        OUTPUT_CUT_BYTES + 200,
      );
      expect(page.entries.some((entry) => entry.id === "j6")).toBe(false);
      // Every heavy field gone: the rest of the window is a few hundred bytes, not the 180 KB the file holds.
      const others = page.entries.filter((entry) => entry.id !== "t8");
      expect(Buffer.byteLength(JSON.stringify(others), "utf8")).toBeLessThan(4096);

      const full = await readEntryOutput(file, EntryId.parse("t3"));
      expect(messageField(full, "details")).toEqual({
        trace: { units: heavy },
        changes: [{ tool: "write", args: { content: heavy } }],
        cwd: "/work",
        wallTimeMs: 3,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("ignores an incomplete last line until it is completed", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "growing.jsonl");
      const third = message("u3", "u2", "three");
      await writeFile(
        file,
        [header("growing"), message("u1", null, "one"), message("u2", "u1", "two")].join("\n") +
          `\n${third.slice(0, 30)}`,
        "utf8",
      );

      const first = await readEntryWindow(file, {});
      expect(first.fileLastId).toBe(EntryId.parse("u2"));
      expect(ids(first.entries)).toEqual(["u1", "u2"]);

      await expect(readEntryOutput(file, EntryId.parse("u3"))).rejects.toMatchObject({
        appError: { code: "not_found" },
      });
      await appendFile(file, `${third.slice(30)}\n`, "utf8");
      const second = await readEntryWindow(file, {});
      expect(second.fileLastId).toBe(EntryId.parse("u3"));
      expect(ids(second.entries)).toEqual(["u1", "u2", "u3"]);
      expect(textOf(await readEntryOutput(file, EntryId.parse("u3")))).toBe("three");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reads a rewritten file from its current contents", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "rewritten.jsonl");
      await writeFile(
        file,
        `${[header("first"), message("u1", null, "one"), message("u2", "u1", "two")].join("\n")}\n`,
        "utf8",
      );
      expect(ids((await readEntryWindow(file, {})).entries)).toEqual(["u1", "u2"]);

      await writeFile(
        file,
        `${[header("second"), message("x1", null, "replaced")].join("\n")}\n`,
        "utf8",
      );
      expect(ids((await readEntryWindow(file, {})).entries)).toEqual(["x1"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("an index made before omp rewrote the file in place, longer and with the same start, is made again", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "maintained.jsonl");
      await writeFile(file, chain(["one", "two", "three", "four", "five"]), "utf8");
      // Reading one entry's whole output indexes the file.
      expect(textOf(await readEntryOutput(file, EntryId.parse("u4")))).toBe("four");

      // omp's maintenance rewrites the whole file with an entry grown (`rewriteEntries`), then appends to it.
      const grown = `two ${"grown ".repeat(20)}`;
      await writeFile(file, chain(["one", grown, "three", "four", "five", "six"]), "utf8");
      const branch = await readEntryWindow(file, { leafId: EntryId.parse("u5") });
      expect(ids(branch.entries)).toEqual(["u1", "u2", "u3", "u4", "u5"]);
      expect(branch.entries.map(textOf)).toEqual(["one", grown, "three", "four", "five"]);
      expect(textOf(await readEntryOutput(file, EntryId.parse("u4")))).toBe("four");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("an in-place rewrite that leaves the bytes before the index's end where they were is caught when an entry is read", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "shifted.jsonl");
      const kept = ["four ".repeat(40), "five ".repeat(40)];
      await writeFile(file, chain(["one", "2", "3333", ...kept]), "utf8");
      expect(textOf(await readEntryOutput(file, EntryId.parse("u1")))).toBe("one");

      // u2 grows by as much as u3 shrinks, so u4 and u5 keep their bytes and places; then u6 is added.
      await writeFile(file, chain(["one", "2222", "3", ...kept, "six"]), "utf8");
      const branch = await readEntryWindow(file, { leafId: EntryId.parse("u5") });
      expect(ids(branch.entries)).toEqual(["u1", "u2", "u3", "u4", "u5"]);
      expect(branch.entries.map(textOf)).toEqual(["one", "2222", "3", ...kept]);
      expect(textOf(await readEntryOutput(file, EntryId.parse("u3")))).toBe("3");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("a title omp rewrote in place keeps the index: only the lines after its end are read", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "titled.jsonl");
      // omp's title slot: the first line, padded so that it takes 256 bytes with its newline.
      const titleSlot = (title: string): string => {
        const bare = {
          type: "title",
          v: 1,
          title,
          source: "user",
          updatedAt: "2026-11-12T00:00:00.000Z",
        };
        const pad = " ".repeat(255 - Buffer.byteLength(JSON.stringify({ ...bare, pad: "" })));
        return JSON.stringify({ ...bare, pad });
      };
      const texts = ["one", "two", "three", "four", "five"].map((text) => `${text} `.repeat(30));
      await writeFile(file, `${titleSlot("First title")}\n${chain(texts)}`, "utf8");
      expect((await indexSessionFile(file)).records.has(EntryId.parse("u2"))).toBe(true);

      const handle = await open(file, "r+");
      try {
        // omp renames the chat: the first line again, as long as before.
        await handle.write(`${titleSlot("A much longer second title")}\n`, 0, "utf8");
        // u2's id changes where it is, which only a scan from the first byte would see.
        const at = (await readFile(file)).indexOf('"id":"u2"');
        await handle.write('"id":"w2"', at, "utf8");
      } finally {
        await handle.close();
      }
      await appendFile(file, `${message("u6", "u5", "six")}\n`, "utf8");

      const index = await indexSessionFile(file);
      expect(index.records.has(EntryId.parse("u2"))).toBe(true);
      expect(index.records.has(EntryId.parse("w2"))).toBe(false);
      expect(index.fileLastId).toBe(EntryId.parse("u6"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("a branch read before is right after the chat grew, went back to an earlier message, or names an entry again", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "grown.jsonl");
      await writeFile(file, chain(["one", "two", "three", "four", "five"]), "utf8");
      /** All that is above the chat's end, through the index: the end, and the entries before it. */
      const above = async (): Promise<unknown[]> => {
        const { leafId } = await indexSessionFile(file);
        if (leafId === null) throw new Error("The chat has no end.");
        const window = await readEntryWindow(file, { before: leafId, countOlder: true });
        expect(window.olderEntries).toBe(0);
        return [...ids(window.entries), leafId];
      };
      expect(await above()).toEqual(["u1", "u2", "u3", "u4", "u5"]);
      const { records } = await indexSessionFile(file);
      await appendFile(file, `${message("u6", "u5", "six")}\n${message("u7", "u6", "seven")}\n`);
      expect(await above()).toEqual(["u1", "u2", "u3", "u4", "u5", "u6", "u7"]);
      // Edited back at the third.
      await appendFile(file, `${message("w4", "u3", "other")}\n`);
      expect(await above()).toEqual(["u1", "u2", "u3", "w4"]);
      await appendFile(file, `${message("w5", "w4", "five")}\n`);
      expect(await above()).toEqual(["u1", "u2", "u3", "w4", "w5"]);
      // An entry written again, under another one.
      await appendFile(file, `${message("w4", "u1", "moved")}\n${message("w6", "w5", "six")}\n`);
      expect(await above()).toEqual(["u1", "w4", "w5", "w6"]);
      // The same entries all the way, never a copy of them.
      expect((await indexSessionFile(file)).records).toBe(records);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("the indexes of many short chats stay, so that going around them reads none again", async () => {
    const root = await makeTempRoot();
    try {
      const files = Array.from({ length: 12 }, (_, index) => path.join(root, `chat${index}.jsonl`));
      const readAll = async () => {
        const indexes = [];
        for (const file of files) indexes.push(await indexSessionFile(file));
        return indexes;
      };
      for (const file of files) await writeFile(file, chain(["one", "two"]), "utf8");
      const first = await readAll();
      const again = await readAll();
      expect(again.map((index, at) => index === first[at])).toEqual(files.map(() => true));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("refuses a leaf that is not in the file, and a before id that is not on the branch", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "refuse.jsonl");
      await writeFile(
        file,
        `${[
          header("refuse"),
          message("r1", null, "root"),
          message("a2", "r1", "A"),
          message("b3", "r1", "B"),
        ].join("\n")}\n`,
        "utf8",
      );
      await expect(
        readEntryWindow(file, { leafId: EntryId.parse("missing") }),
      ).rejects.toMatchObject({ appError: { code: "not_found" } });
      await expect(
        readEntryWindow(file, { leafId: EntryId.parse("a2"), before: EntryId.parse("b3") }),
      ).rejects.toMatchObject({ appError: { code: "not_found" } });
      await expect(readEntryOutput(file, EntryId.parse("missing"))).rejects.toMatchObject({
        appError: { code: "not_found" },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("refuses a session file the store does not list, including one outside the sessions root", async () => {
    const root = await makeTempRoot();
    try {
      const sessionsRoot = path.join(root, "sessions");
      const listed = path.join(sessionsRoot, "-work", "listed.jsonl");
      const outside = path.join(root, "outside.jsonl");
      await mkdir(path.dirname(listed), { recursive: true });
      await writeFile(
        listed,
        `${[header("listed"), message("u1", null, "listed text")].join("\n")}\n`,
        "utf8",
      );
      await writeFile(
        outside,
        `${[header("outside"), message("o1", null, "outside text")].join("\n")}\n`,
        "utf8",
      );
      const store = new SessionFileStore({
        sessionsRoot,
        home: root,
        tempRoot: path.join(root, "tmp"),
      });

      const page = await store.readEntryWindow({ sessionFile: SessionFilePath.parse(listed) });
      expect(ids(page.entries)).toEqual(["u1"]);
      await expect(
        store.readEntryWindow({ sessionFile: SessionFilePath.parse(outside) }),
      ).rejects.toMatchObject({ appError: { code: "not_found" } });
      await expect(
        store.readEntryOutput({
          sessionFile: SessionFilePath.parse(outside),
          entryId: EntryId.parse("o1"),
        }),
      ).rejects.toMatchObject({ appError: { code: "not_found" } });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("session entry pictures", () => {
  test("carries the bytes of a picture omp saved beside the session, and keeps references it cannot load", async () => {
    const root = await makeTempRoot();
    try {
      const file = path.join(root, "pictures.jsonl");
      const blobs = path.join(root, "blobs");
      await mkdir(blobs, { recursive: true });
      const saved = Buffer.from("a saved picture");
      const savedHex = "a".repeat(64);
      const missingHex = "b".repeat(64);
      const largeHex = "c".repeat(64);
      await writeFile(path.join(blobs, savedHex), saved);
      await writeFile(path.join(blobs, largeHex), Buffer.alloc(IMAGE_BLOB_MAX_BYTES + 1));
      await writeFile(
        file,
        `${[
          header("p"),
          pictureResult("p1", null, `blob:sha256:${savedHex}`),
          pictureResult("p2", "p1", `blob:sha256:${missingHex}`),
          pictureResult("p3", "p2", `blob:sha256:${largeHex}`),
        ].join("\n")}\n`,
        "utf8",
      );

      const window = await readEntryWindow(file, { blobsDir: blobs });
      expect(window.entries.map(pictureData)).toEqual([
        saved.toString("base64"),
        `blob:sha256:${missingHex}`,
        `blob:sha256:${largeHex}`,
      ]);

      const withoutBlobs = await readEntryWindow(file, {});
      expect(pictureData(withoutBlobs.entries[0])).toBe(`blob:sha256:${savedHex}`);

      // A light window leaves a step's picture out; the step opened has it.
      const light = await readEntryWindow(file, { blobsDir: blobs, light: true });
      expect(messageField(light.entries[0], "content")).toEqual([]);
      const opened = await readEntryOutput(file, EntryId.parse("p1"), blobs);
      expect(pictureData(opened)).toBe(saved.toString("base64"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

function pictureResult(id: string, parentId: string | null, data: string): string {
  return JSON.stringify({
    type: "message",
    id,
    parentId,
    timestamp: "2026-10-04T12:00:00.000Z",
    message: {
      role: "toolResult",
      toolCallId: `call-${id}`,
      toolName: "read",
      content: [
        { type: "text", text: "Read image file [image/png]" },
        { type: "image", data, mimeType: "image/png" },
      ],
      isError: false,
    },
  });
}

/** The data of an entry's second content part, the picture; undefined when there is none. */
function pictureData(entry: Record<string, unknown> | undefined): unknown {
  const parts = messageField(entry, "content");
  const part: unknown = Array.isArray(parts) ? parts[1] : undefined;
  return isJsonObject(part) ? part.data : undefined;
}
