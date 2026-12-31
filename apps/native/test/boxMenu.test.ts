/** The box's `/` and `@` menu: which rows it lists, and what choosing one puts in the box. */
import { describe, expect, test } from "bun:test";
import type { FileSearchCandidate, ThreadId } from "@omp-app/contracts";
import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import { chooseRow, menuRows, type Trigger, triggerAt } from "../src/boxMenu";

const commands = [
  { name: "compact", description: "Shrink the context", source: "builtin" },
  { name: "model", description: "Pick a model", source: "builtin" },
  { name: "review", description: "Review the changes", source: "skill", aliases: ["cr"] },
] as unknown as ChatHostCommand[];

const files = [
  { path: "src/app.ts", kind: "file", score: 1 },
  { path: "src", kind: "directory", score: 0.9 },
  { path: "notes/lecture 3.md", kind: "file", score: 0.5 },
] as unknown as FileSearchCandidate[];

describe("the box's menu", () => {
  test("a / at the box's start lists the commands that hold what is typed, those starting with it first", () => {
    const trigger = triggerAt("/r", 2);
    expect(trigger?.kind).toBe("command");
    const names = menuRows(trigger as never, commands, []).map((row) => row.key);
    expect(names).toEqual(["/review"]);
    // An alias counts, and "e" is inside several names.
    expect(menuRows(triggerAt("/e", 2) as never, commands, []).map((row) => row.key)).toEqual([
      "/model",
      "/review",
    ]);
  });

  test("choosing a command puts /name and a space, the caret after it, and closes the menu", () => {
    const trigger = triggerAt("/rev please", 4);
    const [row] = menuRows(trigger as never, commands, []);
    expect(chooseRow("/rev please", trigger as never, row as never)).toEqual({
      text: "/review  please",
      caret: 8,
      staysOpen: false,
    });
  });

  test("an @ in the middle of a message lists files; a file becomes its mention, quoted when its name has a space", () => {
    const text = "look at @lec and tell me";
    const trigger = triggerAt(text, 12);
    expect(trigger?.kind).toBe("file");
    const rows = menuRows(trigger as never, [], files);
    const spaced = rows.find((row) => row.kind === "file" && row.path.includes(" "));
    expect(chooseRow(text, trigger as never, spaced as never).text).toBe(
      'look at @"notes/lecture 3.md"  and tell me',
    );
  });

  test("a folder keeps the menu open inside it", () => {
    const trigger = triggerAt("@sr", 3);
    const folder = menuRows(trigger as never, [], files).find(
      (row) => row.kind === "file" && row.folder,
    );
    expect(chooseRow("@sr", trigger as never, folder as never)).toEqual({
      text: "@src/",
      caret: 5,
      staysOpen: true,
    });
    expect(triggerAt("@src/", 5)).toMatchObject({ kind: "file", query: "src/" });
  });

  test("no menu for a / that is not the box's first word, or an @ inside a word", () => {
    expect(triggerAt("see /model", 10)).toBeNull();
    expect(triggerAt("me@mail", 7)).toBeNull();
  });

  test("the chats known here stand over the files, those found besides under them; a tap puts the chat's name in, as the link it stands for", () => {
    const chat = {
      id: "01a2a1c6-9d81-74e2-a0b2-286c66ddb2b0" as ThreadId,
      name: "Home servers",
      agent: true,
    };
    const trigger = triggerAt("ask @ho", 7) as Trigger;
    const other = { ...chat, id: "01a2a1c4-375f-71d0-891c-d35bebd73b28" as ThreadId, agent: false };
    const file = [{ path: "home.md", kind: "file" }] as never;
    const rows = menuRows(trigger, [], file, [], { first: [chat], more: [other] });
    expect(rows.map((row) => row.kind)).toEqual(["chat", "file", "chat"]);
    const [first] = rows;
    if (first === undefined) throw new Error("no row");
    const link = "@[Home servers](omp-chat:01a2a1c6-9d81-74e2-a0b2-286c66ddb2b0) ";
    expect(chooseRow("ask @ho", trigger, first)).toEqual({
      text: `ask ${link}`,
      caret: 4 + link.length,
      staysOpen: false,
    });
  });
});
