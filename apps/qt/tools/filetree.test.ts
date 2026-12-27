// The Files panel's tree (`qml/filetree.mjs`) against the web app's: its path names (`panels/files/names.ts`) for the
// same paths, and the rows, notes, badges and words `FilesPanel.tsx` makes, for the same listings.
import { describe, expect, test } from "bun:test";
import { baseName as webBase, childPath as webChild, parentOf as webParent } from "../../ui/src/panels/files/names";
import {
	baseName,
	childPath,
	count,
	findLabel,
	gitMarks,
	itemsOf,
	noteWords,
	parentOf,
	parentRow,
	treeOf,
	typeAhead,
	watchedPaths,
} from "../qml/filetree.mjs";

const file = (name: string, extra: Record<string, unknown> = {}) => ({ name, kind: "file", size: 1, modifiedMs: 1, ignored: false, ...extra });
const dir = (name: string) => file(name, { kind: "directory" });
const listing = (entries: unknown[], extra: Record<string, unknown> = {}) => ({ entries, truncated: false, total: entries.length, ...extra });

describe("paths, as names.ts", () => {
	test("base, parent, child", () => {
		for (const path of ["a", "a/b", "a/b/c.md", ".hidden", "dir/", "x/.y"]) {
			expect(baseName(path)).toBe(webBase(path));
			expect(parentOf(path)).toBe(webParent(path));
		}
		for (const [directory, name] of [["", "a"], ["a", "b"], ["a/b", "c.md"]]) expect(childPath(directory, name)).toBe(webChild(directory, name));
	});
});

describe("the tree, as the panel walks it", () => {
	const listings = {
		"": listing([dir("src"), dir("docs"), file("README.md"), file("link", { kind: "symlink", targetInside: true }), file("out", { kind: "symlink" })]),
		src: listing([dir("lib"), file("main.ts")], { truncated: true, total: 7_250 }),
		"src/lib": listing([file("a.ts")]),
		docs: listing([file("guide.md")]),
		link: listing([file("inside.txt")]),
	};
	test("rows: depth first through the expanded directories only", () => {
		const { rows, notes } = treeOf(listings, ["src", "src/lib", "link", "gone"], {});
		expect(rows.map((row: { path: string; depth: number }) => `${row.depth}:${row.path}`)).toEqual([
			"0:src",
			"1:src/lib",
			"2:src/lib/a.ts",
			"1:src/main.ts",
			"0:docs",
			"0:README.md",
			"0:link",
			"1:link/inside.txt",
			"0:out",
		]);
		// The cut-short folder's note follows its last row.
		expect(Object.keys(notes)).toEqual(["3"]);
		expect(notes[3][0].directory).toBe("src");
		expect(notes[3][0].depth).toBe(1);
	});
	test("a found-in folder gets its note; one with nothing under it shows its note after its own row", () => {
		const found = { ...listings, docs: listing([], { total: 0 }) };
		const { rows, notes } = treeOf(found, ["docs"], { docs: "zzz" });
		const docsAt = rows.findIndex((row: { path: string }) => row.path === "docs");
		expect(notes[docsAt][0].match).toBe("zzz");
		const items = itemsOf({ rows, notes });
		expect(items.map((item: { kind: string }) => item.kind).filter((kind: string) => kind === "note").length).toBe(1);
		expect(items[docsAt + 1].kind).toBe("note");
	});
	test("an empty folder makes no rows and no notes", () => {
		expect(treeOf({ "": listing([]) }, [], {})).toEqual({ rows: [], notes: {} });
		expect(treeOf({}, [], {})).toEqual({ rows: [], notes: {} });
	});
	test("typing to jump, and Left's parent", () => {
		const { rows } = treeOf(listings, ["src"], {});
		const at = (path: string) => rows.findIndex((row: { path: string }) => row.path === path);
		expect(typeAhead(rows, at("src"), "r")).toBe(at("README.md"));
		expect(typeAhead(rows, at("README.md"), "s")).toBe(at("src"));
		expect(typeAhead(rows, -1, "do")).toBe(at("docs"));
		expect(typeAhead(rows, 0, "zz")).toBe(-1);
		expect(parentRow(rows, at("src/main.ts"))).toBe(at("src"));
		expect(parentRow(rows, at("docs"))).toBe(-1);
	});
});

describe("badges, watching and words, as the panel's", () => {
	test("git's badges: four kinds, under the folder only", () => {
		const state = {
			repositoryRoot: "/repo",
			dirtyFiles: [
				{ path: "app/a.ts", status: "modified" },
				{ path: "app/b.ts", status: "added" },
				{ path: "app/c.ts", status: "untracked" },
				{ path: "app/d.ts", status: "deleted" },
				{ path: "app/e.ts", status: "renamed" },
				{ path: "other/f.ts", status: "modified" },
				{ path: "appendix.md", status: "modified" },
			],
		};
		expect(gitMarks(state, "/repo/app")).toEqual({ "a.ts": "M", "b.ts": "A", "c.ts": "U", "d.ts": "D" });
		expect(gitMarks({ repositoryRoot: null, dirtyFiles: state.dirtyFiles }, "/repo/app")).toEqual({});
	});
	test("what the server watches", () => {
		expect(watchedPaths(["a", "b", "a"], "b")).toEqual(["", "a", "b"]);
		expect(watchedPaths([], null)).toEqual([""]);
		expect(watchedPaths([], "x.md")).toEqual(["", "x.md"]);
		expect(watchedPaths(Array.from({ length: 80 }, (_, n) => `d${n}`), null).length).toBe(64);
	});
	test("a note's words, as FolderNoteView's", () => {
		const cut = listing(Array.from({ length: 5_000 }, (_, n) => file(`f${n}`)), { truncated: true, total: 12_345 });
		expect(noteWords({ directory: "", depth: 0, listing: cut, match: undefined })).toBe("5,000 of 12,345 entries in this folder are listed.");
		expect(noteWords({ directory: "src/big", depth: 1, listing: cut, match: "f1" })).toBe("12,345 entries in big have “f1” in their names; 5,000 are listed.");
		expect(noteWords({ directory: "src", depth: 1, listing: listing([], { total: 0 }), match: "x" })).toBe("Nothing in src has “x” in its name.");
		expect(noteWords({ directory: "src", depth: 1, listing: listing([file("x1")]), match: "x" })).toBe("1 entry in src has “x” in its name.");
		expect(noteWords({ directory: "src", depth: 1, listing: listing([file("x1"), file("x2")]), match: "x" })).toBe("2 entries in src have “x” in their names.");
		expect(findLabel({ directory: "" })).toBe("Find in this folder by name");
		expect(findLabel({ directory: "a/b" })).toBe("Find in b by name");
		for (const n of [0, 7, 999, 1_000, 12_345, 1_234_567]) expect(count(n)).toBe(n.toLocaleString("en-US"));
	});
});

describe("changing files, as the panel's", () => {
	test("Keep both, as names.ts", async () => {
		const { keepBothName: webKeep } = await import("../../ui/src/panels/files/names");
		const { keepBothName } = await import("../qml/filetree.mjs");
		for (const [name, taken] of [
			["notes.md", ["notes.md"]],
			["notes.md", ["notes.md", "notes (1).md", "notes (2).md"]],
			[".env", [".env"]],
			["archive.tar.gz", ["archive.tar.gz"]],
			["Makefile", ["Makefile", "Makefile (1)"]],
		] as const)
			expect(keepBothName(name, [...taken])).toBe(webKeep(name, new Set(taken)));
	});
	test("the naming dialog and where a row's New file goes", async () => {
		const { directoryOf, localName, nameAllowed, namesIn, namingWords } = await import("../qml/filetree.mjs");
		expect(namingWords({ kind: "file", directory: "" })).toEqual({ title: "New file", where: "In the folder", button: "Make it" });
		expect(namingWords({ kind: "folder", directory: "src/lib" })).toEqual({ title: "New folder", where: "In src/lib", button: "Make it" });
		expect(namingWords({ kind: "rename", path: "src/a.ts" })).toEqual({ title: "Rename", where: "In src", button: "Rename" });
		expect(namingWords({ kind: "rename", path: "a.ts" }).where).toBe("In the folder");
		for (const [text, ok] of [["a.txt", true], ["  ", false], ["", false], ["a/b", false], [" b ", true]] as const) expect(nameAllowed(text)).toBe(ok);
		expect(directoryOf({ path: "src/lib", entry: { kind: "directory" } })).toBe("src/lib");
		expect(directoryOf({ path: "src/a.ts", entry: { kind: "file" } })).toBe("src");
		expect(directoryOf({ path: "a.ts", entry: { kind: "file" } })).toBe("");
		expect(namesIn({ "": { entries: [{ name: "a" }, { name: "b" }] } }, "")).toEqual(["a", "b"]);
		expect(namesIn({}, "src")).toEqual([]);
		expect(localName("/tmp/upload me.txt")).toBe("upload me.txt");
	});
});
