import { chatsNamedIn, type ThreadId, withChatsNamed } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { CHATS_OFFERED, mentionChat, offeredChats } from "./chatsToMention";
import { shortenMentions, typedOf } from "./mentionLabels";
import { findTrigger, type Trigger } from "./triggers";

const id = (n: number): ThreadId =>
  `01a2a1c6-9d81-74e2-a0b2-28${String(n).padStart(10, "0")}` as ThreadId;
const agents = [
  { id: id(1), name: "Home servers and audits" },
  { id: id(2), name: "Résumé and internship applications" },
];
const names = (rows: readonly { readonly name: string }[]): readonly string[] =>
  rows.map(({ name }) => name);
const chat = (n: number, name: string) => ({ id: id(n), name });

test("the agents come first, then the chats of the list that fit; never the chat that gets the message", () => {
  const listed = [
    chat(3, "Restart the server"),
    chat(2, "Résumé and internship applications"),
    chat(4, "A walk in the park"),
  ];
  const known = { agents, listed };
  expect(offeredChats(known, [], "", null)).toEqual({
    first: agents.map((each) => ({ ...each, agent: true })),
    more: [],
  });
  const { first } = offeredChats(known, [], "res", null);
  expect(names(first)).toEqual(["Résumé and internship applications", "Restart the server"]);
  expect(first.map(({ agent }) => agent)).toEqual([true, false]);
  expect(names(offeredChats(known, [], "res", id(2)).first)).toEqual(["Restart the server"]);
});

test("what the server finds stands under everything else, each chat once, and only what still fits", () => {
  const listed = [chat(3, "Restart the server")];
  const found = [chat(3, "Restart the server"), chat(5, "Old research"), chat(6, "Rest day")];
  const rows = offeredChats({ agents, listed }, found, "res", null);
  expect(names(rows.first)).toEqual(["Résumé and internship applications", "Restart the server"]);
  expect(names(rows.more)).toEqual(["Old research", "Rest day"]);
  expect(names(offeredChats({ agents, listed }, found, "rese", null).more)).toEqual([
    "Old research",
  ]);
});

test("only a few chats that are no agents are offered: the files stand under them", () => {
  const many = Array.from({ length: 12 }, (_, n) => chat(10 + n, `Report ${n}`));
  const rows = offeredChats({ agents, listed: many }, many, "rep", null);
  expect(rows.first).toHaveLength(CHATS_OFFERED);
  expect(rows.more).toHaveLength(CHATS_OFFERED);
});

/** Types `words` into an empty box and takes the chat's row, as the menu does. */
function taken(words: string, named: { id: ThreadId; name: string }, kept: Map<string, string>) {
  const trigger = findTrigger(words, words.length, kept.keys()) as Trigger;
  const next = mentionChat(words, trigger, { ...named, agent: false }, kept);
  return shortenMentions(next.text, next.caret, kept);
}

test("a chat's row puts its name in, as one piece that says which chat it is", () => {
  const kept = new Map<string, string>();
  const box = taken("ask @home serv", { id: id(1), name: "Home [servers]" }, kept);
  expect(box).toEqual({ text: "ask @Home (servers) ", caret: 20 });
  expect(chatsNamedIn(kept.get("@Home (servers)") ?? "")).toEqual([
    { chat: id(1), name: "Home (servers)" },
  ]);
});

test("two chats of one name stay two", () => {
  const kept = new Map<string, string>();
  const first = taken("@notes", { id: id(1), name: "Notes" }, kept);
  const second = taken(`${first.text}@notes`, { id: id(2), name: "Notes" }, kept);
  expect(second.text).toBe("@Notes @Notes (0002) ");
  expect(kept.size).toBe(2);
});

test("a message that comes back to the box has its links, and nothing of what was added to it", () => {
  const typed = `tell @[Home servers](omp-chat:${id(1)}) that it is done`;
  expect(typedOf(withChatsNamed(typed))).toBe(typed);
  expect(typedOf("nothing was added here")).toBe("nothing was added here");
});
