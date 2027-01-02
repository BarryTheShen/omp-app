/** The drawer's sections, as the web app's list has them: Agents, Pinned, Chats. */
import type { AgentRow, ChatHelpers, FolderPath } from "@omp-app/contracts";
import type { ChatElsewhere } from "../../ui/src/sidebar/otherFolders";
import { PERSISTENT } from "../../ui/src/standing/persistentChats";
import { agentHolds, chatsUnder, type JobChat } from "../../ui/src/standing/words";
import type { ChatRow } from "./chatRows";
import type { HelpersOf } from "./helperRooms";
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
  /** The helpers of the chat above it, unfolded, in a block with room for so many rows. */
  | {
      readonly kind: "helpers";
      readonly key: string;
      readonly of: HelpersOf;
      readonly room: number;
    }
  /** A chat of another folder that a search found by its name. */
  | { readonly kind: "found"; readonly key: string; readonly chat: ChatElsewhere }
  /** Words in place of rows: no agent yet, or none of this folder's chats, or none matching the search. */
  | { readonly kind: "note"; readonly key: string; readonly text: string };

/** The item of a chat's unfolded helpers. */
export const helpersKey = (chat: string): string => `helpers:${chat}`;

/** Words in place of the chats: none in the folder, none matching in any, or not known yet while the rest is read. */
export function noChats(words: string, searching: boolean): string {
  if (words.trim() === "") return "No chats in this folder yet.";
  return searching ? "Searching all folders…" : `No chat title contains "${words.trim()}".`;
}

/** Where a chat stands in its section: those that wait for you, then those at work (or of another folder), then the rest. */
const placeOf = ({ mark, elsewhere }: ChatRow): number =>
  mark === "waiting" ? 0 : mark === "running" || mark === "paused" || elsewhere !== null ? 1 : 2;

const inPlace = (rows: readonly ChatRow[]): ChatRow[] =>
  [...rows].sort((a, b) => placeOf(a) - placeOf(b));

/**
 * The list as it shows: the persistent agents, of every folder and always in one order, then the agents that work job by
 * job, then the folder's other chats: the pinned ones in the order they were pinned. A search keeps the rows whose title
 * holds its words, among the folder's older chats too, and the agents whose name or a job of theirs does; the chats it
 * finds in other folders stand after this folder's. Else a chat of another folder stands among Chats while it does
 * something or is open; one of an agent's jobs only under its agent. A folder with no chats of its own says so where they
 * would stand; with nothing at all the list is empty and the drawer says it. A folded section shows only its header,
 * except while searching (as the web list's).
 */
export function drawerItems(
  list: Pick<
    ChatList,
    "rows" | "elsewhere" | "older" | "persistent" | "canMove" | "persistentRead"
  >,
  /** The server's agents that work job by job. */
  agents: readonly AgentRow[],
  words: string,
  folded: ReadonlySet<string> = new Set(),
  /** The chats on the screen. */
  open: ReadonlySet<string> = new Set(),
  /** The chats whose helpers show under them, by id. */
  unfolded: ReadonlyMap<string, { readonly chat: ChatHelpers; readonly room: number }> = new Map(),
  /** What a search found in other folders. */
  others: { readonly chats: readonly ChatElsewhere[]; readonly asking: boolean } = {
    chats: [],
    asking: false,
  },
  /** The order the chats stand in, given the one they would now: held while a finger aims at them. */
  heldOrder: (ids: readonly string[]) => readonly string[] = (ids) => ids,
): DrawerItem[] {
  const under = (id: string, title: string, folder: FolderPath | null): DrawerItem[] => {
    const helpers = unfolded.get(id);
    return helpers === undefined
      ? []
      : [
          {
            kind: "helpers",
            key: helpersKey(id),
            of: { chat: helpers.chat, title, folder },
            room: helpers.room,
          },
        ];
  };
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
  const withHelpers = (title: string, row: ChatRow): DrawerItem[] => [
    { kind: "row", key: `${title}:${row.id}`, row },
    ...under(row.id, row.title, row.file?.folder ?? row.elsewhere),
  ];
  const chats = (title: string, of: readonly ChatRow[]): DrawerItem[] =>
    of.length === 0
      ? []
      : section(title, of.length, () => of.flatMap((row) => withHelpers(title, row)));
  const placed = (of: readonly ChatRow[]): ChatRow[] => {
    const byId = new Map<string, ChatRow>(inPlace(of).map((row) => [row.id, row]));
    return heldOrder([...byId.keys()]).flatMap((id) => byId.get(id) ?? []);
  };
  const named = new Set<string>([...elsewhere, ...lasting].map((row) => row.id));
  const found = others.chats.filter((chat) => !named.has(chat.id));

  const items = [
    // There without an agent too, where the server can have one: it says how to begin the first.
    ...(lasting.length + listed.length === 0 && (wanted !== "" || !list.canMove)
      ? []
      : section("Agents", lasting.length + listed.length, () =>
          lasting.length + listed.length === 0 && list.persistentRead
            ? [{ kind: "note", key: "no-agents", text: PERSISTENT.none }]
            : [
                ...lasting.flatMap((row) => withHelpers("Agents", row)),
                ...listed.flatMap((agent): DrawerItem[] => [
                  { kind: "agent", key: `agent:${agent.id}`, agent },
                  ...chatsUnder(agent).flatMap((job): DrawerItem[] => [
                    { kind: "job", key: `job:${job.chat}`, job },
                    ...under(job.chat, job.title, job.folder),
                  ]),
                ]),
              ],
        )),
    ...chats(
      "Pinned",
      rows.filter((row) => row.pinned),
    ),
    ...(wanted === ""
      ? chats("Chats", placed([...rows.filter((row) => !row.pinned), ...elsewhere]))
      : [
          ...chats("This folder", inPlace(rows.filter((row) => !row.pinned))),
          ...(elsewhere.length + found.length === 0
            ? []
            : section("Other folders", elsewhere.length + found.length, () => [
                ...inPlace(elsewhere).flatMap((row) => withHelpers("Other folders", row)),
                ...found.map(
                  (chat): DrawerItem => ({ kind: "found", key: `found:${chat.id}`, chat }),
                ),
              ])),
        ]),
  ];
  // What a search found says enough; what it did not find anywhere, the drawer says.
  if (wanted !== "" || rows.length > 0 || items.length === 0) return items;
  // This folder's chats are all persistent agents.
  if (lasting.some((row) => row.elsewhere === null)) return items;
  const at = items.findIndex((item) => item.kind === "header" && item.title === "Chats");
  const note: DrawerItem = { kind: "note", key: "note", text: noChats("", false) };
  return at === -1 ? [...items, note] : [...items.slice(0, at), note, ...items.slice(at)];
}
