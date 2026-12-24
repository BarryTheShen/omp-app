// The chat list as the web app's sidebar draws it (`apps/ui/src/sidebar/Sidebar.tsx`): the sections the core makes
// (`omp_core::chat_list`, the session's `chatList`) turned into the rows a ListView draws, a header before each section.
// A search keeps the rows whose title has the words and opens folded sections; a section left with no rows is not shown,
// except Chats. Running in other folders does not fold, as on the web.

/** The sections that fold (their names are kept folded across launches by the window). */
export function foldable(label) {
  return label !== "Running in other folders";
}

/** The list's items: `{kind: "header", label, foldable, folded}` and `{kind: "row", section, …row}`. */
export function listItems(sections, query, folded) {
  const needle = query.trim().toLowerCase();
  const items = [];
  for (const section of sections) {
    // The older chats a search read (`older`) show only for a search's words.
    const rows =
      needle === "" ? section.rows.filter((row) => !row.older) : section.rows.filter((row) => row.title.toLowerCase().indexOf(needle) !== -1);
    if (rows.length === 0 && section.label !== "Chats") continue;
    const canFold = foldable(section.label);
    const shut = canFold && needle === "" && folded.indexOf(section.label) !== -1;
    items.push({ kind: "header", label: section.label, foldable: canFold, folded: shut });
    if (shut) continue;
    for (const row of rows) items.push(Object.assign({ kind: "row", section: section.label }, row));
  }
  return items;
}

/**
 * The workspaces over the chats, each by its name, else its first chat's title (`names`: as the list has it, until the
 * workspace keeps it). A search shows those whose name has its words: all of them kept the chats found out of sight.
 */
export function workspaceItems(tabs, names, query, folded) {
  const needle = query.trim().toLowerCase();
  const items = tabs
    .map((tab) => ({ kind: "workspace", tab, label: tab.title || tab.firstTitle || names[tab.firstThreadId] || "New workspace" }))
    .filter((item) => item.label.toLowerCase().includes(needle));
  if (items.length === 0) return [];
  const shut = needle === "" && folded.indexOf("Workspaces") !== -1;
  const header = { kind: "header", label: "Workspaces", foldable: true, folded: shut };
  return shut ? [header] : [header, ...items];
}

/** Whether the items hold any chat (the list then says nothing of being empty). */
export function hasRows(items) {
  return items.some((item) => item.kind === "row");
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

/** One phrase for a screen reader, as the web's row says it: the title, its folder, its state. */
export function spoken(row) {
  const parts = [row.title];
  if (row.place) parts.push("in " + row.place);
  if (row.mark && MARK_WORDS[row.mark]) parts.push(MARK_WORDS[row.mark]);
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
