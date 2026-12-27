import { expect, test } from "bun:test";
import { join } from "node:path";
import { withAttached, withHostContext } from "@omp-app/contracts";
import { withFilePaths } from "./sent-files";

const CHAT = join("/chats", "work", "a.jsonl");
const FILES = [
  { name: "a plan#2.md", size: "2.4 MB" },
  { name: "pasted-text.txt", size: "60 KB" },
];
const NAMED = `Attached files:
- \`${join("/chats/work/a/local", "a plan#2.md")}\` (2.4 MB)
- \`${join("/chats/work/a/local", "pasted-text.txt")}\` (60 KB)`;

test("files sent along are named by their paths, between what was typed and what the person has open", () => {
  const page = { kind: "page", title: "Attached files (in this chat's local:// folder):" };
  const sent = withHostContext(withAttached("look here", FILES), "browser", page);
  const open = sent.slice(withAttached("look here", FILES).length);
  expect(open).toContain("local://");
  expect(withFilePaths(sent, CHAT)).toBe(`look here\n\n${NAMED}${open}`);
});

test("files alone, and a message without any", () => {
  expect(withFilePaths(withAttached("", FILES), CHAT)).toBe(NAMED);
  const typed = "what is `local://a plan#2.md`?";
  expect(withFilePaths(typed, CHAT)).toBe(typed);
});
