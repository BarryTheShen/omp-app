// The chat list's items, search, folds and row menu, as the web app's sidebar has them (`Sidebar.tsx` 213-216,
// 461-480, 1014-1080).
import { expect, test } from "bun:test";
import {
	hasRows,
	listItems,
	menuOf,
	shownIds,
	spoken,
	toggled,
	workspaceItems,
} from "../qml/chatlist.mjs";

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

const SECTIONS = [
	{ label: "Running in other folders", rows: [row("x", "Elsewhere work", { place: "other", menu: false, stop: "ask", mark: "running" })] },
	{ label: "Needs you", rows: [row("w", "Answer me", { mark: "waiting" })] },
	{ label: "Pinned", rows: [row("p", "Pinned plan", { pinned: true })] },
	{ label: "Chats", rows: [row("a", "Fix the parser"), row("b", "Plan the trip")] },
];

const labels = (items: ReturnType<typeof listItems>) =>
	items.map((item: { kind: string; label?: string; id?: string }) => (item.kind === "header" ? `# ${item.label}` : item.id));

test("each section comes with its header, in the core's order", () => {
	expect(labels(listItems(SECTIONS, "", []))).toEqual([
		"# Running in other folders",
		"x",
		"# Needs you",
		"w",
		"# Pinned",
		"p",
		"# Chats",
		"a",
		"b",
	]);
});

test("a folded section keeps its header only, and Running in other folders does not fold", () => {
	const items = listItems(SECTIONS, "", ["Pinned", "Running in other folders"]);
	expect(labels(items)).toEqual(["# Running in other folders", "x", "# Needs you", "w", "# Pinned", "# Chats", "a", "b"]);
	expect(items.find((item: { label?: string }) => item.label === "Pinned")).toMatchObject({ folded: true, foldable: true });
	expect(toggled(["Pinned"], "Pinned")).toEqual([]);
	expect(toggled([], "Chats")).toEqual(["Chats"]);
});

test("a search keeps the matching rows, opens folded sections and drops empty ones except Chats", () => {
	const items = listItems(SECTIONS, "  PLAN ", ["Pinned"]);
	expect(labels(items)).toEqual(["# Pinned", "p", "# Chats", "b"]);
	const none = listItems(SECTIONS, "nothing like it", []);
	expect(labels(none)).toEqual(["# Chats"]);
	expect(hasRows(none)).toBe(false);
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
	expect(menuOf(SECTIONS[0].rows[0]).map((entry: { text: string }) => entry.text)).toEqual(["Stop running"]);
	expect(menuOf(row("n", "New chat", { menu: false }))).toEqual([]);
});

test("a row is spoken as the web's: title, folder, state", () => {
	expect(spoken(SECTIONS[0].rows[0])).toBe("Elsewhere work, in other, running");
	expect(spoken(row("w", "Answer me", { mark: "waiting" }))).toBe("Answer me, waiting for you");
	expect(spoken(row("c", "Later", { mark: "continuing" }))).toBe("Later, continues after its usage limit");
	expect(spoken(row("a", "Plain"))).toBe("Plain");
});

test("the workspaces stand over the chats by name; a search keeps those it names, and none folded away", () => {
	const tabs = [
		{ id: "a", title: "Notes" },
		{ id: "b", firstThreadId: "t1" },
		{ id: "c" },
	];
	const shown = (query: string, folded: string[] = []) =>
		workspaceItems(tabs, { t1: "Plan the trip" }, query, folded).map((item) => item.label);
	expect(shown("")).toEqual(["Workspaces", "Notes", "Plan the trip", "New workspace"]);
	expect(shown("", ["Workspaces"])).toEqual(["Workspaces"]);
	expect(shown(" plan ", ["Workspaces"])).toEqual(["Workspaces", "Plan the trip"]);
	// The chats found begin the list.
	expect(shown("long chat")).toEqual([]);
	expect(workspaceItems([], {}, "", [])).toEqual([]);
});
