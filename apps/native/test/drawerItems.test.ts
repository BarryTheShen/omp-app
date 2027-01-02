/** The drawer's sections: Agents (the persistent ones, then those with jobs), Pinned, Chats; the order in each; a search. */
import { describe, expect, test } from "bun:test";
import type { AgentJob, AgentRow } from "@omp-app/contracts";
import { keptOrder } from "../../ui/src/sidebar/heldOrder";
import type { ChatElsewhere } from "../../ui/src/sidebar/otherFolders";
import type { ChatRow } from "../src/chatRows";
import { drawerItems, noChats } from "../src/drawerItems";

/** What the list says when it holds no agent. */
const NO_AGENTS =
  "! No persistent agents yet. Start one with New chat, or move a chat here from its menu.";

const row = (id: string, title: string, extra: Partial<ChatRow> = {}): ChatRow => ({
  id: id as never,
  title,
  updatedAt: null,
  running: false,
  pinned: false,
  persistent: false,
  toAll: false,
  mark: null,
  elsewhere: null,
  file: null,
  ...extra,
});

const elsewhere = (id: string, title: string, mark: ChatRow["mark"], folder = "/other"): ChatRow =>
  row(id, title, { elsewhere: folder as never, mark });

const list = {
  rows: [
    row("p", "Pinned plan", { pinned: true }),
    row("pr", "Pinned runner", { pinned: true, mark: "running" }),
    row("pw", "Pinned waiter", { pinned: true, mark: "waiting" }),
    row("c", "Common chat"),
    row("u", "Paused chat", { mark: "paused" }),
    row("l", "After its limit", { mark: "continuing" }),
    row("w", "Waiting one", { mark: "waiting" }),
  ],
  elsewhere: [
    elsewhere("ew", "Elsewhere question", "waiting"),
    elsewhere("e", "Elsewhere plan", "running"),
    elsewhere("ei", "Elsewhere idle", null),
  ],
  older: [row("o", "Old plan"), row("q", "Old question")],
  readingOlder: false,
  persistent: [] as readonly ChatRow[],
  canMove: false,
  persistentRead: true,
};
const lasting = (id: string, title: string, extra: Partial<ChatRow> = {}): ChatRow =>
  row(id, title, { persistent: true, ...extra });

const job = (state: AgentJob["state"], chat: string | null, title: string): AgentJob =>
  ({ id: `job-${chat}`, state, chat, title }) as unknown as AgentJob;

const scout = {
  id: "scout",
  name: "Scout",
  on: true,
  folder: "/agents/scout",
  jobs: [
    job("asks", "j1", "Read the plan"),
    job("working", "j2", "Count the tests"),
    job("working", "j3", "Sort the notes"),
    job("working", "j4", "Fourth"),
    job("waiting", null, "Not begun"),
  ],
} as unknown as AgentRow;
const quiet = {
  id: "quiet",
  name: "Night watch",
  on: true,
  folder: "/agents/quiet",
  jobs: [],
} as unknown as AgentRow;

type Of = Parameters<typeof drawerItems>;
const shape = (
  words: string,
  of: Of[0] = list,
  agents: Of[1] = [],
  folded?: Of[3],
  open?: Of[4],
  unfolded?: Of[5],
  others?: Of[6],
  order?: Of[7],
) =>
  drawerItems(of, agents, words, folded, open, unfolded, others, order).map((item) => {
    switch (item.kind) {
      case "header":
        return `# ${item.title}${item.folded ? `, ${item.count} folded` : ""}`;
      case "note":
        return `! ${item.text}`;
      case "agent":
        return `@ ${item.agent.name}`;
      case "job":
        return `  ${item.job.label}`;
      case "helpers":
        return `  ${item.room} rows of ${item.of.title} in ${item.of.folder}`;
      case "found":
        return `~ ${item.chat.name}`;
      default:
        return String(item.row.id);
    }
  });

describe("the drawer's sections", () => {
  test("the pinned keep their places; of the others those that wait for you come first, then those at work", () => {
    expect(shape("")).toEqual([
      "# Pinned",
      "p",
      "pr",
      "pw",
      "# Chats",
      "w",
      "ew",
      "u",
      "e",
      "c",
      "l",
    ]);
  });

  test("a chat of another folder that does nothing stands there only while it is open", () => {
    const open = new Set(["ei"]);
    expect(shape("", list, [], undefined, open).slice(-4)).toEqual(["e", "ei", "c", "l"]);
  });

  test("the agents head the list, each with the chats of at most three open jobs, which stand nowhere else", () => {
    const running = {
      ...list,
      rows: [row("c", "Common chat")],
      elsewhere: [
        elsewhere("j1", "Read the plan", "waiting", "/agents/scout"),
        elsewhere("j4", "Fourth", "running", "/agents/scout"),
        elsewhere("e", "Elsewhere plan", "running"),
      ],
    };
    expect(shape("", running, [scout, quiet])).toEqual([
      "# Agents",
      "@ Scout",
      "  Read the plan, waiting for you",
      "  Count the tests, running",
      "  Sort the notes, running",
      "@ Night watch",
      "# Chats",
      "e",
      "c",
    ]);
  });

  test("persistent agents head the list, of every folder and in one order whatever they do; a search finds them", () => {
    const of = {
      ...list,
      rows: [row("c", "Common chat")],
      elsewhere: [],
      canMove: true,
      persistent: [
        lasting("a", "The app"),
        lasting("n", "The network", { elsewhere: "/other" as never, mark: "running" }),
        lasting("r", "Applications", { mark: "waiting" }),
      ],
    };
    expect(shape("", of, [quiet])).toEqual([
      "# Agents",
      "a",
      "n",
      "r",
      "@ Night watch",
      "# Chats",
      "c",
    ]);
    expect(shape("network", of)).toEqual(["# Agents", "n"]);
    // Every chat of this folder is one: nothing says that the folder has none.
    expect(shape("", { ...of, rows: [] })).toEqual(["# Agents", "a", "n", "r"]);
    expect(shape("", { ...of, rows: [], persistent: of.persistent.slice(1, 2) })).toEqual([
      "# Agents",
      "n",
      "! No chats in this folder yet.",
    ]);
  });

  test("without an agent their section says how to begin one, once the server said there is none; one from before them has no section", () => {
    const one = { ...list, rows: [row("c", "Common chat")], elsewhere: [], canMove: true };
    expect(shape("", one)).toEqual(["# Agents", NO_AGENTS, "# Chats", "c"]);
    expect(shape("", { ...one, persistentRead: false })).toEqual(["# Agents", "# Chats", "c"]);
    expect(shape("common", one)).toEqual(["# This folder", "c"]);
    expect(shape("", { ...one, canMove: false })).toEqual(["# Chats", "c"]);
  });

  test("a search keeps the chats and the agents that hold its words, and drops empty sections", () => {
    expect(shape("pinned plan", list, [scout])).toEqual(["# Pinned", "p"]);
    expect(shape("NIGHT", list, [scout, quiet])).toEqual(["# Agents", "@ Night watch"]);
    // An agent by a job's title.
    expect(shape("count the", list, [scout, quiet]).slice(0, 2)).toEqual(["# Agents", "@ Scout"]);
  });

  test("a search finds this folder's chats first, the older ones too, then those of other folders", () => {
    expect(shape("old")).toEqual(["# This folder", "o", "q"]);
    const found = {
      asking: false,
      chats: ["e", "x"].map(
        (id) => ({ id, name: `Plan ${id}`, at: {} }) as unknown as ChatElsewhere,
      ),
    };
    // One that runs is listed once, with what it does.
    expect(shape("plan", list, [], undefined, undefined, undefined, found)).toEqual([
      "# Pinned",
      "p",
      "# This folder",
      "o",
      "# Other folders",
      "e",
      "~ Plan x",
    ]);
    expect(shape("nothing of the kind")).toEqual([]);
    expect(noChats("nothing of the kind", true)).toBe("Searching all folders…");
    expect(noChats("nothing of the kind", false)).toBe(
      'No chat title contains "nothing of the kind".',
    );
  });

  test("an order that is held keeps the chats where they are; the pinned have their own", () => {
    const held = (ids: readonly string[]) => keptOrder(["l", "c", "u"], ids);
    const shown = shape("", list, [], undefined, undefined, undefined, undefined, held);
    expect(shown.slice(4)).toEqual(["# Chats", "l", "c", "u", "w", "ew", "e"]);
  });

  test("a folder with no chats of its own says so where they would stand", () => {
    const empty = { ...list, rows: [], elsewhere: [], older: [] };
    const other = [elsewhere("e", "Elsewhere plan", "running")];
    expect(shape("", { ...empty, elsewhere: other }, [quiet])).toEqual([
      "# Agents",
      "@ Night watch",
      "! No chats in this folder yet.",
      "# Chats",
      "e",
    ]);
    // Nothing at all: no rows, and the drawer's own empty words show.
    expect(shape("", empty)).toEqual([]);
  });

  test("a chat's unfolded helpers stand right under it, also under an agent's, and go with its section", () => {
    const known = {
      ...list,
      rows: [
        row("c", "Common chat", {
          file: { folder: "/work" as never, sessionFile: "/s/c.jsonl" as never },
        }),
      ],
      elsewhere: [elsewhere("e", "Elsewhere plan", "running")],
    };
    const unfolded = new Map(
      ["c", "e", "j2"].map((id, at) => [id, { chat: { threadId: id } as never, room: at + 1 }]),
    );
    expect(shape("", known, [scout], undefined, undefined, unfolded)).toEqual([
      "# Agents",
      "@ Scout",
      "  Read the plan, waiting for you",
      "  Count the tests, running",
      "  3 rows of Count the tests in /agents/scout",
      "  Sort the notes, running",
      "# Chats",
      "e",
      "  2 rows of Elsewhere plan in /other",
      "c",
      "  1 rows of Common chat in /work",
    ]);
    const folded = new Set(["Agents", "Chats"]);
    expect(shape("", known, [scout], folded, undefined, unfolded)).toEqual([
      "# Agents, 1 folded",
      "# Chats, 2 folded",
    ]);
  });

  test("a folded section shows only its header with its count; a search shows its matching rows again", () => {
    const folded = new Set(["Agents", "Pinned", "Chats"]);
    expect(shape("", list, [scout, quiet], folded)).toEqual([
      "# Agents, 2 folded",
      "# Pinned, 3 folded",
      "# Chats, 6 folded",
    ]);
    expect(shape("plan", list, [quiet], folded)).toEqual([
      "# Pinned",
      "p",
      "# This folder",
      "o",
      "# Other folders",
      "e",
    ]);
  });
});
