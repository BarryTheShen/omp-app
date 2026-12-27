/**
 * Writes `threads.json`: Workbench's list and a shown thread after many kinds of change (a thread updated, a new one,
 * one of a chat the list does not name, the main chat, no summary, the same time as another, entries added or not),
 * made by the web app's own `withChange`, `withNews` and `afterChange` (`apps/ui/src/panels/workbench/threads.ts`). The desktop
 * app's Rust (`src/threads.rs`) is held to them by `tests/threads.rs`, so both apps keep Workbench current alike.
 *
 *   bun apps/qt/core/tests/fixtures/threads.ts
 */
import { afterChange, withChange, withNews } from "../../../../ui/src/panels/workbench/threads";

const thread = (id: string, updatedAt: number, fields: Record<string, unknown> = {}) => ({
  id,
  title: `Thread ${id}`,
  kind: "task",
  state: "open",
  owner: "chat-a",
  createdAt: 1,
  createdBy: { kind: "person" },
  updatedAt,
  progress: null,
  unanswered: 0,
  links: [],
  last: null,
  entries: 3,
  ...fields,
});

const list = {
  threads: [
    thread("t5", 50),
    thread("t4", 40, { owner: null }),
    thread("t3", 30),
    thread("t2", 30),
    thread("t1", 10),
  ],
  mainChat: "chat-a",
  chats: [{ threadId: "chat-a", title: "Main", folder: "/demo/folder" }],
  briefing: null,
};
const older = { threads: list.threads, mainChat: null };

const changes = [
  { list, change: { id: "t1", at: 60, summary: thread("t1", 60, { title: "Moved up" }) } },
  { list, change: { id: "t9", at: 70, summary: thread("t9", 70) } },
  { list, change: { id: "t8", at: 30, summary: thread("t8", 30) } },
  { list, change: { id: "t2", at: 30, summary: thread("t2", 30, { state: "closed" }) } },
  { list, change: { id: "t3", at: 5, summary: thread("t3", 5, { pinnedAt: 99 }) } },
  { list, change: { id: "t6", at: 80, summary: thread("t6", 80, { owner: "chat-z" }) } },
  { list, change: { id: "t7", at: 80, summary: thread("t7", 80, { owner: null }) } },
  { list, change: { id: null, at: 90 } },
  { list, change: { id: "t1", at: 90 } },
  { list: older, change: { id: "t2", at: 95, summary: thread("t2", 95) } },
  { list: older, change: { id: "t2", at: 95, summary: thread("t2", 95, { owner: null }) } },
].map(({ list, change }) => ({ list, change, output: withChange(list as never, change as never) }));

// What a server says changed since the list held was read (`since: "found"`).
const started = {
  ...list,
  briefing: { text: "Old", at: 1 },
  stamp: "run.1",
  left: [{ owner: "chat-a", ids: ["t0", "tx"] }],
};
const chats = [...list.chats, { threadId: "chat-z", title: "Other", folder: "/demo/other" }];
const news = [
  { threads: [], mainChat: "chat-a", chats, stamp: "run.2", since: "found" },
  {
    threads: [
      thread("t1", 90, { title: "Moved up" }),
      thread("t0", 30, { state: "closed" }),
      thread("t9", 30, { owner: "chat-z" }),
    ],
    mainChat: "chat-z",
    chats,
    briefing: { text: "New", at: 2 },
    stamp: "run.3",
    since: "found",
  },
].map((news) => ({ list: started, news, output: withNews(started as never, news as never) }));

const entries = [
  {
    id: "e1",
    at: 1,
    by: { kind: "person" },
    type: "created",
    title: "Thread t1",
    kind: "task",
    text: "",
    owner: null,
  },
  { id: "e2", at: 2, by: { kind: "app" }, type: "update", text: "Started" },
  { id: "e3", at: 3, by: { kind: "app" }, type: "update", text: "Done" },
];
const shown = { summary: thread("t1", 10), entries };
// The person's own words under its first entry; an entry posted with some comes without them, and is read.
const quoted = {
  ...shown,
  quotes: { e1: [{ thread: "t2", entry: "e2", title: "Thread t2", at: 5, words: "On Friday." }] },
};
const added = { id: "e4", at: 15, by: { kind: "app" }, type: "update", text: "Sent" };
const reads = [
  { shown, change: { id: "t1", at: 11, summary: thread("t1", 11, { seenAt: 11 }) } },
  { shown, change: { id: "t1", at: 12, summary: thread("t1", 12, { entries: 4 }) } },
  { shown, change: { id: "t1", at: 13 } },
  { shown: null, change: { id: "t1", at: 14, summary: thread("t1", 14) } },
  { shown: quoted, change: { id: "t1", at: 11, summary: thread("t1", 11, { seenAt: 11 }) } },
  {
    shown: quoted,
    change: { id: "t1", at: 15, summary: thread("t1", 15, { entries: 4 }), entry: added },
  },
  { shown: quoted, change: { id: "t1", at: 15, summary: thread("t1", 15, { entries: 4 }) } },
].map(({ shown, change }) => ({
  shown,
  change,
  output: afterChange(shown as never, change as never),
}));

await Bun.write(
  new URL("./threads.json", import.meta.url),
  `${JSON.stringify({ changes, news, reads }, null, 1)}\n`,
);
console.log(
  `threads.json: ${changes.length} list changes and ${reads.length} thread changes, from the web app's own code.`,
);
