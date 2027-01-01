import { expect, test } from "bun:test";
import {
  chatMention,
  chatsAsLinks,
  chatsNamedIn,
  fitOfName,
  fittingNames,
  mentionName,
  splitHostContext,
  type ThreadId,
  withChatLinks,
  withChatsNamed,
  withHostContext,
  withMentions,
  withNamesAlone,
} from "../src/index";

const HOME = "01a2a1c6-9d81-74e2-a0b2-286c66ddb2b0" as ThreadId;
const APPLY = "01a2a1c4-375f-71d0-891c-d35bebd73b28" as ThreadId;
const typed = `ask ${chatMention(HOME, "Home servers")} and ${chatMention(APPLY, "Home servers 2")}, then ${chatMention(HOME, "Home servers")} again`;
const alone = "ask @Home servers and @Home servers 2, then @Home servers again";

test("a chat's message shows the names alone, tells which chats they are, and has its links back", () => {
  const sent = withChatsNamed(typed);
  expect(sent.startsWith(`${alone}\n\n<mentions source="omp-app">\n`)).toBe(true);
  expect(sent).toContain(HOME);
  expect(sent).toContain(APPLY);
  const back = splitHostContext(sent);
  expect(back.text).toBe(alone);
  expect(back.mentions?.items.map(({ title }) => title)).toEqual([
    "Home servers",
    "Home servers 2",
  ]);
  expect(withChatLinks(back.text, back.mentions)).toBe(typed);
});

test("an extension's own block after it, and what was open beside the box, take nothing of it away", () => {
  const page = {
    title: "Birthday menu",
    uri: "siyuan://blocks/20261118234433-s84elov",
    content: "…",
  };
  const sent = withHostContext(
    withMentions(withChatsNamed(typed), "siyuan", "", [page]),
    "siyuan",
    { kind: "page", title: "Journal" },
  );
  const back = splitHostContext(sent);
  expect(back.context?.title).toBe("Journal");
  expect(back.mentions?.items.map(({ title }) => title)).toEqual([
    "Home servers",
    "Home servers 2",
    "Birthday menu",
  ]);
  expect(withChatLinks(back.text, back.mentions)).toBe(typed);
});

test("a message that names no chat, and a command's line, go as they are", () => {
  expect(withChatsNamed("mail me@home.org @src/app.ts")).toBe("mail me@home.org @src/app.ts");
  const command = `/plan with ${chatMention(HOME, "Home servers")}`;
  expect(withChatsNamed(command)).toBe(command);
});

test("a thread's text keeps the links: they are drawn as the name, and its title and previews have the name alone", () => {
  expect(chatsNamedIn(typed)).toEqual([
    { chat: HOME, name: "Home servers" },
    { chat: APPLY, name: "Home servers 2" },
  ]);
  expect(withNamesAlone(typed)).toBe(alone);
  expect(chatsAsLinks(`see ${chatMention(HOME, "a_b *c*")}`)).toBe(
    `see [@a\\_b \\*c\\*](omp-chat:${HOME})`,
  );
  expect(chatsAsLinks("[a file](notes.md)")).toBe("[a file](notes.md)");
});

test("a name stands on one line, without the brackets its link ends at, and is cut when it is long", () => {
  expect(mentionName("  Fix\n[ios] the   list ")).toBe("Fix (ios) the list");
  expect(chatMention(HOME, mentionName("@Home servers what is left"))).toContain(
    "@[Home servers what is left]",
  );
  const long = mentionName("word ".repeat(40));
  expect(long.length).toBeLessThanOrEqual(60);
  expect(long.endsWith("…")).toBe(true);
  expect(chatsNamedIn(chatMention(HOME, long))).toEqual([{ chat: HOME, name: long }]);
});

test("a name is found by the starts of its words first, whatever the accents and capitals", () => {
  const name = "Résumé and internship applications";
  expect(fitOfName(name, "res")).toBe(2);
  expect(fitOfName(name, "RÉSUMÉ appl")).toBe(2);
  expect(fitOfName(name, "tern")).toBe(1);
  expect(fitOfName(name, "res home")).toBe(0);
  expect(fitOfName("家里的服务器", "服务")).toBe(1);
  expect(fitOfName(name, "")).toBe(2);
  const names = ["Understand this", "Standing jobs", "Home servers", "Stand"];
  expect(fittingNames(names, "stand", (each) => each)).toEqual([
    "Standing jobs",
    "Stand",
    "Understand this",
  ]);
});
