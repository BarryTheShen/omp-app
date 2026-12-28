// The palette shows the rows the web app's palette shows: by scope and typed words, typed-only rows once something is
// typed, a search's finds always, each group cut as the web's.

import { describe, expect, test } from "bun:test";
import { emptyText, groupsOf, moreText, shownRows, typedHint } from "../qml/palette.mjs";

type Row = { key: string; group: string; label: string; detail?: string; typed?: true; found?: true };

const command = (key: string, label: string, extra: Partial<Row> = {}): Row => ({ key, group: "Commands", label, ...extra });
const chat = (n: number): Row => ({ key: `chat:${n}`, group: "Chats", label: `Chat ${n}` });

const ROWS: Row[] = [
	command("app:newChat", "New chat"),
	command("panel:usage", "Side panel: Usage"),
	command("theme:paper", "Theme: Paper", { detail: "Light", typed: true }),
	command("omp:retry", "/retry", { detail: "Retry the last turn", typed: true }),
	{ key: "file:a.txt", group: "Files", label: "a.txt" },
	...Array.from({ length: 12 }, (_, n) => chat(n + 1)),
	{ key: "meaning:x", group: "Chats", label: "Talked about paper", found: true },
	{ key: "model:a", group: "Models", label: "Model A", detail: "fake/a" },
];

const keys = (scope: string, query: string): string[] => shownRows(groupsOf(ROWS, scope, query)).map((row: Row) => row.key);

describe("palette rows", () => {
	test("before typing: commands whole without typed-only rows, other groups their first 8, finds always", () => {
		const groups = groupsOf(ROWS, "All", "");
		expect(groups.map((each: { group: string }) => each.group)).toEqual(["Commands", "Files", "Chats", "Models"]);
		expect(groups[0].shown.map((row: Row) => row.key)).toEqual(["app:newChat", "panel:usage"]);
		expect(groups[2].shown).toHaveLength(8);
		expect(groups[2].more).toBe(5);
		expect(moreText(groups[2].more, "")).toBe("Type to find 5 more");
		expect(typedHint("All", "")).toBe("Type to find one of the chat's commands");
		expect(typedHint("Chats", "")).toBe("");
	});

	test("typed words match label and detail; typed-only rows show; a scope keeps its group", () => {
		expect(keys("All", "paper")).toEqual(["theme:paper", "file:a.txt", "meaning:x"]);
		expect(keys("All", "light")).toEqual(["theme:paper", "file:a.txt", "meaning:x"]);
		expect(keys("Commands", "RETRY")).toEqual(["omp:retry"]);
		expect(keys("Models", "fake/")).toEqual(["model:a"]);
		expect(typedHint("All", "x")).toBe("");
	});

	test("after typing a group shows 30, then says how many more", () => {
		const many: Row[] = Array.from({ length: 31 }, (_, n) => chat(n + 1));
		const [chats] = groupsOf(many, "Chats", "chat");
		expect(chats.shown).toHaveLength(30);
		expect(moreText(chats.more, "chat")).toBe("1 more match: keep typing");
		expect(moreText(2, "chat")).toBe("2 more matches: keep typing");
	});

	test("nothing to show says why", () => {
		expect(groupsOf(ROWS, "All", "zzz").map((each: { group: string }) => each.group)).toEqual(["Files", "Chats"]);
		expect(groupsOf([], "Files", "")).toEqual([]);
		expect(emptyText("Files", "", "/demo/folder")).toBe("Type to search /demo/folder.");
		expect(emptyText("Chats", "zzz", "/demo/folder")).toBe("Nothing matches.");
	});
});
