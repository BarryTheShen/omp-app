import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionFilePath, withAppNotice, withAttached, withHostContext } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { withFilePaths } from "./sent-files";
import { setIn } from "./words";

let root: string | null = null;
afterEach(async () => {
  if (root !== null) await removeTree(root);
  root = null;
});

const CHAT = SessionFilePath.parse(join("/chats", "work", "a.jsonl"));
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

test("a thread's notice names the files of its own chat by their paths, also set in; another chat's stay", async () => {
  root = await mkdtemp(join(tmpdir(), "omp-sent-files-"));
  const folder = join(root, "a", "local");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "bread & butter.txt"), "");
  const sent = withAttached("The list <here>.", [{ name: "bread & butter.txt", size: "2 KB" }]);
  const notice = (words: string) =>
    withAppNotice("thread", `Thread x1: the person wrote:\n\n${words}\n\nReply in the thread.`);
  const named = `The list <here>.\n\nAttached files:\n- \`${join(folder, "bread & butter.txt")}\` (2 KB)`;
  expect(withFilePaths(notice(sent), SessionFilePath.parse(join(root, "a.jsonl")))).toBe(
    notice(named),
  );
  expect(withFilePaths(notice(setIn(sent)), SessionFilePath.parse(join(root, "a.jsonl")))).toBe(
    notice(setIn(named)),
  );
  expect(withFilePaths(notice(sent), SessionFilePath.parse(join(root, "b.jsonl")))).toBe(
    notice(sent),
  );
});
