// The chat list as the web app's sidebar draws it (`apps/ui/src/sidebar/Sidebar.tsx`): the agents (`agents.mjs`) and the
// sections the core makes (`omp_core::chat_list`, the session's `chatList`) turned into the rows a ListView draws, a header
// before each section. A search keeps the rows whose title has the words and opens folded sections; a section left with no
// rows is not shown, except Chats.
import { agentHolds, chatsUnder, markOf, rowLabel, rowLine, weekWords } from "./agents.mjs";

/**
 * The core's sections as they show beside the agents: a chat of another folder stands there while it works, waits or is
 * `shown`, and an agent's only under its agent.
 */
export function standing(sections, agents, shown) {
  const folders = agents.map((agent) => agent.folder);
  const stands = (row) =>
    row.folder === undefined || ((row.mark !== null || row.id === shown) && folders.indexOf(row.folder) === -1);
  return sections.map((section) => Object.assign({}, section, { rows: section.rows.filter(stands) }));
}

/** Whether the chat is one of another folder at rest, which stands in the list only while it is shown. */
export function restsElsewhere(sections, id) {
  return sections.some((section) => section.rows.some((row) => row.id === id && row.folder !== undefined && row.mark === null));
}

/**
 * The list's items: `{kind: "header", label, folded}`, `{kind: "agent", id, name, line, used, label, mark}`, `{kind: "job", id, title,
 * mark, label}` (an agent's open job by its chat) and `{kind: "row", section, …row}`. `agents` is null where the server has
 * none: no section for them then. A chat with helpers (`counts`, `helperlist.mjs`) has `helpers`, what is said of them,
 * `recent`, how many, and `unfolded`, whether they show under it.
 */
export function listItems(agents, sections, query, folded, now, counts = {}, unfolded = []) {
  const helped = (item) => {
    const chat = counts[item.id];
    if (chat === undefined) return item;
    return Object.assign(item, {
      helpers: chat.said,
      recent: chat.recent,
      sessionFile: item.sessionFile || chat.sessionFile,
      unfolded: unfolded.indexOf(item.id) !== -1,
    });
  };
  const needle = query.trim().toLowerCase();
  const items = [];
  /** Its header; whether its rows show. */
  const begin = (label) => {
    const shut = needle === "" && folded.indexOf(label) !== -1;
    items.push({ kind: "header", label, folded: shut });
    return !shut;
  };
  const listed = (agents ?? []).filter((agent) => agentHolds(agent, needle));
  // There without an agent too: its ＋ makes the first.
  if (agents !== null && (needle === "" || listed.length > 0) && begin("Agents"))
    for (const agent of listed) {
      items.push({
        kind: "agent",
        id: agent.id,
        name: agent.name,
        line: rowLine(agent, now),
        used: weekWords(agent),
        label: rowLabel(agent, now),
        mark: markOf(agent),
      });
      for (const job of chatsUnder(agent))
        items.push(helped({ kind: "job", id: job.chat, title: job.title, mark: job.mark, label: job.label }));
    }
  for (const section of sections) {
    // The older chats a search read (`older`) show only for a search's words.
    const rows =
      needle === "" ? section.rows.filter((row) => !row.older) : section.rows.filter((row) => row.title.toLowerCase().indexOf(needle) !== -1);
    if ((rows.length === 0 && section.label !== "Chats") || !begin(section.label)) continue;
    for (const row of rows) items.push(helped(Object.assign({ kind: "row", section: section.label }, row)));
  }
  return items;
}

/** Whether the items hold any agent or chat (the list then says nothing of being empty). */
export function hasRows(items) {
  return items.some((item) => item.kind !== "header");
}

/** The ids of the chats shown, so the search by meaning leaves them out. */
export function shownIds(items) {
  return items.filter((item) => item.kind === "row").map((item) => item.id);
}

/** The section names folded after a click on one's header. */
export function toggled(folded, label) {
  return folded.indexOf(label) === -1 ? folded.concat([label]) : folded.filter((each) => each !== label);
}

const MARK_WORDS = {
  waiting: "waiting for you",
  paused: "paused",
  running: "running",
  continuing: "continues after its usage limit",
};

/** One phrase for a screen reader, as the web's row says it: the title, its folder, its state, its helpers. */
export function spoken(row) {
  const parts = [row.title];
  if (row.place) parts.push("in " + row.place);
  if (row.mark && MARK_WORDS[row.mark]) parts.push(MARK_WORDS[row.mark]);
  if (row.helpers) parts.push(row.helpers);
  return parts.join(", ");
}

/** The row menu's entries, in the web's order: Pin or Unpin, Rename, Stop running, Add to the to-do list, Delete…. */
export function menuOf(row) {
  const entries = [];
  // Pin is the row's own button on a computer (the web's menu has it on a phone only).
  if (row.menu) entries.push({ action: "rename", text: "Rename", shape: "pencil-line" });
  if (row.stop) entries.push({ action: "stop", text: "Stop running", shape: "circle-stop" });
  if (row.menu) {
    entries.push({ action: "todo", text: "Add to the to-do list", shape: "list-plus" });
    entries.push({ action: "delete", text: "Delete…", shape: "trash", danger: true });
  }
  return entries;
}
