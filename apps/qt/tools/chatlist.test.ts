// The chat list's items, search, folds and row menu, as the web app's sidebar has them (`Sidebar.tsx` 213-216,
// 461-480, 1014-1080).
import { expect, test } from "bun:test";
import {
	hasRows,
	listItems,
	menuOf,
	restsElsewhere,
	shownIds,
	spoken,
	standing,
	toggled,
} from "../qml/chatlist.mjs";
import { countsOf, withHelpers } from "../qml/helperlist.mjs";

const row = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
	id,
	title,
	mark: null,
	pinned: false,
	stop: null,
	menu: true,
	sessionFile: `/f/${id}.jsonl`,
	...extra,
});

const elsewhere = (id: string, folder: string, mark: string | null) =>
	row(id, `Elsewhere ${id}`, { place: folder.slice(1), folder, menu: false, stop: "ask", mark });

const SECTIONS = [
	{ label: "Pinned", rows: [row("p", "Pinned plan", { pinned: true })] },
	{
		label: "Chats",
		rows: [
			row("w", "Answer me", { mark: "waiting" }),
			elsewhere("x", "/other", "running"),
			elsewhere("y", "/other", null),
			elsewhere("k", "/agents/keeper", "running"),
			row("a", "Fix the parser"),
			row("b", "Plan the trip"),
		],
	},
];

const job = (state: string, chat: string | null, title: string) => ({ id: `j-${title}`, state, chat, title });
const AGENTS = [
	{
		id: "keeper",
		name: "Board keeper",
		on: true,
		next: null,
		week: 1.5,
		folder: "/agents/keeper",
		jobs: [job("asks", "k", "Look at issue 12"), job("waiting", null, "Plan the board")],
	},
	{ id: "gym", name: "Gym", on: false, next: null, week: 0, folder: "/agents/gym", jobs: [] },
];
const NOW = 1_700_000_000_000;

const labels = (items: ReturnType<typeof listItems>) =>
	items.map((item: { kind: string; label?: string; id?: string }) =>
		item.kind === "header" ? `# ${item.label}` : `${item.kind} ${item.id}`,
	);
const list = (query: string, folded: string[], agents: typeof AGENTS | null = AGENTS) =>
	listItems(agents, standing(SECTIONS, agents ?? [], ""), query, folded, NOW);

test("the agents stand first with their open jobs' chats, then the pinned chats, then the others", () => {
	expect(labels(list("", []))).toEqual([
		"# Agents",
		"agent keeper",
		"job k",
		"agent gym",
		"# Pinned",
		"row p",
		"# Chats",
		"row w",
		"row x",
		"row a",
		"row b",
	]);
	expect(list("", [])[1]).toMatchObject({ name: "Board keeper", line: "Asks you · 1 job waits", used: "$1.50", mark: "asks" });
	expect(list("", [])[2]).toMatchObject({ mark: "asks", label: "Look at issue 12, asks you" });
});

test("a server without agents has no section for them; one where none was made yet has it, for its ＋", () => {
	expect(labels(list("", ["Pinned", "Chats"], null))).toEqual(["# Pinned", "# Chats"]);
	expect(labels(list("", ["Pinned", "Chats"], []))).toEqual(["# Agents", "# Pinned", "# Chats"]);
	expect(labels(list("plan", [], []))[0]).toBe("# Pinned");
});

test("a chat of another folder stands there while it works or is the one shown, an agent's only under its agent", () => {
	const ids = (shown: string) =>
		standing(SECTIONS, AGENTS, shown)[1]?.rows.map((each: { id: string }) => each.id);
	expect(ids("")).toEqual(["w", "x", "a", "b"]);
	expect(ids("y")).toEqual(["w", "x", "y", "a", "b"]);
	expect(ids("k")).toEqual(["w", "x", "a", "b"]);
	expect(["w", "x", "y", "a", "gone"].filter((id) => restsElsewhere(SECTIONS, id))).toEqual(["y"]);
	expect(standing(SECTIONS, [], "")[1]?.rows.map((each: { id: string }) => each.id)).toContain("k");
});

test("a folded section keeps its header only", () => {
	const items = list("", ["Pinned", "Agents"]);
	expect(labels(items)).toEqual(["# Agents", "# Pinned", "# Chats", "row w", "row x", "row a", "row b"]);
	expect(items.find((item: { label?: string }) => item.label === "Pinned")).toMatchObject({ folded: true });
	expect(toggled(["Pinned"], "Pinned")).toEqual([]);
	expect(toggled([], "Chats")).toEqual(["Chats"]);
});

test("a search keeps the matching rows, opens folded sections and drops empty ones except Chats", () => {
	const items = list("  PLAN ", ["Pinned", "Agents"]);
	// The agent for a job of its that has the word; both of its rows stay together.
	expect(labels(items)).toEqual(["# Agents", "agent keeper", "job k", "# Pinned", "row p", "# Chats", "row b"]);
	const none = list("nothing like it", []);
	expect(labels(none)).toEqual(["# Chats"]);
	expect(hasRows(none)).toBe(false);
	expect(hasRows(list("gym", []))).toBe(true);
	expect(shownIds(items)).toEqual(["p", "b"]);
});

test("the row menu offers what the web's does, in its order", () => {
	expect(menuOf(row("a", "A")).map((entry: { text: string }) => entry.text)).toEqual([
		"Rename",
		"Add to the to-do list",
		"Delete…",
	]);
	expect(menuOf(row("a", "A", { pinned: true, stop: "now" })).map((entry: { text: string }) => entry.text)).toEqual([
		"Rename",
		"Stop running",
		"Add to the to-do list",
		"Delete…",
	]);
	// A chat running elsewhere, or one whose first reply still runs, has only what applies to it.
	expect(menuOf(elsewhere("x", "/other", "running")).map((entry: { text: string }) => entry.text)).toEqual(["Stop running"]);
	expect(menuOf(row("n", "New chat", { menu: false }))).toEqual([]);
});

test("a row is spoken as the web's: title, folder, state", () => {
	expect(spoken(elsewhere("x", "/other", "running"))).toBe("Elsewhere x, in other, running");
	expect(spoken(row("w", "Answer me", { mark: "waiting" }))).toBe("Answer me, waiting for you");
	expect(spoken(row("c", "Later", { mark: "continuing" }))).toBe("Later, continues after its usage limit");
	expect(spoken(row("a", "Plain"))).toBe("Plain");
	expect(spoken(row("a", "Plain", { helpers: "2 helpers, 1 working" }))).toBe("Plain, 2 helpers, 1 working");
});

test("an unfolded chat has its helpers under it, with room for those to come and the way to all", () => {
	const counts = countsOf([
		{ threadId: "a", sessionFile: "/f/a.jsonl", working: 1, recent: 12 },
		{ threadId: "k", sessionFile: "/f/k.jsonl", working: 0, recent: 1 },
		{ threadId: "b", sessionFile: "/f/b.jsonl", working: 0, recent: 3 },
	]);
	const items = listItems(AGENTS, standing(SECTIONS, AGENTS, ""), "", ["Pinned"], NOW, counts, ["a", "k", "gone"]);
	const said = (id: string) => items.find((item: { id?: string }) => item.id === id);
	expect(said("a")).toMatchObject({ helpers: "12 helpers, 1 working", unfolded: true });
	expect(said("k")).toMatchObject({ kind: "job", helpers: "1 helper", sessionFile: "/f/k.jsonl", unfolded: true });
	expect(said("b")).toMatchObject({ helpers: "3 helpers", unfolded: false });
	expect(said("w")).not.toHaveProperty("helpers");
	const kinds = (told: object) =>
		withHelpers(items, told)
			.filter((item: { kind: string }) => /helper|room|all/.test(item.kind))
			.map((item: { kind: string }) => item.kind)
			.join(" ");
	// Eight of twelve, before anything of them is read.
	expect(kinds({})).toBe(`room all ${"room ".repeat(8)}all`);
	const told = { a: { rows: [{ kind: "helper", key: "a One" }], total: 360, coming: 7 } };
	expect(kinds(told)).toBe(`room all helper ${"room ".repeat(7)}all`);
	expect(withHelpers(items, told).filter((item: { kind: string }) => item.kind === "all")).toMatchObject([
		{ id: "k", text: "All", label: "All subagents of Look at issue 12" },
		{ id: "a", text: "All 360", label: "All 360 subagents of Fix the parser", file: "/f/a.jsonl" },
	]);
});
