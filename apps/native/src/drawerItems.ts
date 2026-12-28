/** The drawer's sections, as the web app's list has them: Agents, Pinned, Chats. */
import type { AgentRow } from "@omp-app/contracts";
import { PERSISTENT } from "../../ui/src/standing/persistentChats";
import { agentHolds, chatsUnder, type JobChat } from "../../ui/src/standing/words";
import type { ChatRow } from "./chatRows";
import type { ChatList } from "./useChatList";

export type DrawerItem =
  | {
      readonly kind: "header";
      readonly key: string;
      readonly title: string;
      /** Folded: its rows are left out; `count` says how many there are. */
      readonly folded: boolean;
      readonly count: number;
    }
  | { readonly kind: "agent"; readonly key: string; readonly agent: AgentRow }
  /** The chat of an agent's open job, under its agent. */
  | { readonly kind: "job"; readonly key: string; readonly job: JobChat }
  | { readonly kind: "row"; readonly key: string; readonly row: ChatRow }
  /** Words in place of rows: no agent yet, or none of this folder's chats, or none matching the search. */
  | { readonly kind: "note"; readonly key: string; readonly text: string };

/** Words in place of the chats: none in the folder, none matching, or not known yet while the older ones are read. */
export function noChats(words: string, readingOlder: boolean): string {
  if (words.trim() === "") return "No chats in this folder yet.";
  return readingOlder ? "Looking through older chats…" : "No chats match.";
}

/** Where a chat stands in its section: those that wait for you, then those at work (or of another folder), then the rest. */
const placeOf = ({ mark, elsewhere }: ChatRow): number =>
  mark === "waiting" ? 0 : mark === "running" || mark === "paused" || elsewhere !== null ? 1 : 2;

const inPlace = (rows: readonly ChatRow[]): ChatRow[] =>
  [...rows].sort((a, b) => placeOf(a) - placeOf(b));

/**
 * The list as it shows: the persistent agents, of every folder and always in one order, then the agents that work job by
 * job, then the folder's other chats. A search keeps the rows whose title holds its words, among the folder's older chats
 * too, and the agents whose name or a job of theirs does. A chat of another folder stands among Chats while it does
 * something or is open; one of an agent's jobs only under its agent. A folder with no chats of its own (or none matching)
 * says so where they would stand; with nothing at all the list is empty and the drawer says it. A folded section shows
 * only its header, except while searching (as the web list's).
 */
export function drawerItems(
  list: Pick<
    ChatList,
    "rows" | "elsewhere" | "older" | "readingOlder" | "persistent" | "canMove" | "persistentRead"
  >,
  /** The server's agents that work job by job. */
  agents: readonly AgentRow[],
  words: string,
  folded: ReadonlySet<string> = new Set(),
  /** The chats on the screen. */
  open: ReadonlySet<string> = new Set(),
): DrawerItem[] {
  const wanted = words.trim().toLowerCase();
  const keep = (row: ChatRow) => wanted === "" || row.title.toLowerCase().includes(wanted);
  const rows = (wanted === "" ? list.rows : [...list.rows, ...list.older]).filter(keep);
  const lasting = list.persistent.filter(keep);
  const ofAgents = new Set<string>(agents.map((agent) => agent.folder));
  const elsewhere = list.elsewhere.filter(
    (row) =>
      keep(row) &&
      (row.mark !== null || open.has(row.id)) &&
      !(row.elsewhere !== null && ofAgents.has(row.elsewhere)),
  );
  const listed = agents.filter((agent) => agentHolds(agent, wanted));

  const section = (title: string, count: number, inside: () => DrawerItem[]): DrawerItem[] => {
    const shut = wanted === "" && folded.has(title);
    return [
      { kind: "header", key: `h:${title}`, title, folded: shut, count },
      ...(shut ? [] : inside()),
    ];
  };
  const chats = (title: string, of: readonly ChatRow[]): DrawerItem[] =>
    of.length === 0
      ? []
      : section(title, of.length, () =>
          inPlace(of).map((row) => ({ kind: "row", key: `${title}:${row.id}`, row })),
        );

  const items = [
    // There without an agent too, where the server can have one: it says how to begin the first.
    ...(lasting.length + listed.length === 0 && (wanted !== "" || !list.canMove)
      ? []
      : section("Agents", lasting.length + listed.length, () =>
          lasting.length + listed.length === 0 && list.persistentRead
            ? [{ kind: "note", key: "no-agents", text: PERSISTENT.none }]
            : [
                ...lasting.map(
                  (row): DrawerItem => ({ kind: "row", key: `Agents:${row.id}`, row }),
                ),
                ...listed.flatMap((agent): DrawerItem[] => [
                  { kind: "agent", key: `agent:${agent.id}`, agent },
                  ...chatsUnder(agent).map(
                    (job): DrawerItem => ({ kind: "job", key: `job:${job.chat}`, job }),
                  ),
                ]),
              ],
        )),
    ...chats(
      "Pinned",
      rows.filter((row) => row.pinned),
    ),
    ...chats("Chats", [...rows.filter((row) => !row.pinned), ...elsewhere]),
  ];
  if (rows.length > 0 || items.length === 0) return items;
  // This folder's chats are all persistent agents.
  if (wanted === "" && lasting.some((row) => row.elsewhere === null)) return items;
  // Of a search, what it found elsewhere says enough, once this folder's older chats are read.
  if (wanted !== "" && elsewhere.length + lasting.length > 0 && !list.readingOlder) return items;
  const at = items.findIndex((item) => item.kind === "header" && item.title === "Chats");
  const note: DrawerItem = { kind: "note", key: "note", text: noChats(words, list.readingOlder) };
  return at === -1 ? [...items, note] : [...items.slice(0, at), note, ...items.slice(at)];
}
