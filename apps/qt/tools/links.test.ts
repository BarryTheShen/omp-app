// The link rules of replies, as the web app's (`fileLinks.test.ts`, `Markdown.test.ts` there): the same cases.
import { describe, expect, test } from "bun:test";
import { filesOf } from "../../ui/src/links/fileLinks";
import * as web from "../../ui/src/vendor/collab-web/components/transcript/fileHref";
import {
	filesIn,
	headingIndex,
	headingSlug,
	isFileHref,
	linkedFiles,
	linkKind,
	outside,
	resolveFileLink,
} from "../qml/links.mjs";

const folder = "/home/user/work";

describe("what a link does", () => {
	test("paths and file: name files; pages, mail, anchors and //host do not", () => {
		for (const href of ["report.md", "./a/b.csv", "/home/user/work/x.md", "file:///home/user/work/x.md", "dir/", "app.ts:42"])
			expect(isFileHref(href)).toBe(true);
		for (const href of ["https://example.com/a.md", "mailto:a@b.c", "#part", "//cdn.example.com/x.js", "javascript:alert(1)", ""])
			expect(isFileHref(href)).toBe(false);
	});

	test("each kind of link goes where the web's goes; an unknown scheme goes nowhere", () => {
		expect(linkKind("omp-thread:mx8p466787ih0d")).toEqual({ kind: "thread", value: "mx8p466787ih0d" });
		expect(linkKind("#for-ai-agents")).toEqual({ kind: "anchor", value: "for-ai-agents" });
		expect(linkKind("docs/a.md")).toEqual({ kind: "file", value: "docs/a.md" });
		expect(linkKind("siyuan://blocks/20261105162647-ghq0f0w")).toEqual({
			kind: "system",
			value: "siyuan://blocks/20261105162647-ghq0f0w",
		});
		expect(linkKind("https://example.com/a#:~:text=one,two")).toEqual({
			kind: "system",
			value: "https://example.com/a#:~:text=one,two",
		});
		expect(linkKind("mailto:a@b.c").kind).toBe("system");
		for (const href of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "siyuan://plugins/x", "vscode://x"])
			expect(linkKind(href)).toEqual({ kind: "none" });
	});

	test("a thread's or a tool's link opens a page, a mail or a block, never another program's address or a file", () => {
		for (const href of ["https://example.com/a", "http://127.0.0.1:8080/", "mailto:a@b.c", "siyuan://blocks/20261105162647-ghq0f0w"])
			expect(outside(href)).toBe(href);
		for (const href of ["vscode://file/x", "smb://host/share", "file:///etc/passwd", "omp-thread:mx8p466787ih0d", "a.md", "#x", "", undefined])
			expect(outside(href)).toBe("");
	});
});

describe("the files a text links to, before it is clicked", () => {
	test("are the web's: each once, the folder's own alone", () => {
		const text = [
			"See [the plan](docs/plan.md), [again](docs/plan.md) and [its line](src/main.ts:42 \"a title\").",
			"[spaces](<my notes.md>) [page](https://example.com/a.md) [part](#part) ![shot](shot.png) [out](/etc/hosts)",
			"[odd](a(b).md) [mail](mailto:a@b.c) [up](../other/x.md)",
		].join("\n\n");
		expect(linkedFiles(text)).toEqual(web.linkedFiles(text));
		expect(linkedFiles(text)).toContain("my notes.md");
		for (const from of ["", "docs"])
			expect(filesIn(text, folder, from)).toEqual(filesOf(web.linkedFiles(text), folder, from) as string[]);
		expect(linkedFiles("no link at all")).toEqual([]);
	});
});

describe("a heading's anchor", () => {
	test("as GitHub writes it", () => {
		expect(headingSlug("For AI agents")).toBe("for-ai-agents");
		expect(headingSlug("中文")).toBe("中文");
		expect(headingSlug("johnny: your server, and how to reach it with Tailscale")).toBe(
			"johnny-your-server-and-how-to-reach-it-with-tailscale",
		);
		expect(headingSlug("Step 2 — `ssh` in")).toBe("step-2--ssh-in");
		expect(headingSlug("Café_déjà vu 🎉")).toBe("café_déjà-vu-");
	});

	test("a repeated heading's anchor counts on", () => {
		const slugs = ["notes", "notes", "中文"];
		expect(headingIndex(slugs, "notes")).toBe(0);
		expect(headingIndex(slugs, "notes-1")).toBe(1);
		expect(headingIndex(slugs, encodeURIComponent("中文"))).toBe(2);
		expect(headingIndex(slugs, "missing")).toBe(-1);
	});
});

describe("a link's file in the chat's folder", () => {
	test("its escapes, fragment and line dropped", () => {
		expect(resolveFileLink("career/quantitative/report.md", folder)).toEqual({ kind: "file", path: "career/quantitative/report.md" });
		expect(resolveFileLink("./a/../b/My%20File.csv#L10", folder)).toEqual({ kind: "file", path: "b/My File.csv" });
		expect(resolveFileLink("src/app.ts:42:7", folder)).toEqual({ kind: "file", path: "src/app.ts" });
		expect(resolveFileLink("/home/user/work/notes/x.md?raw=1", folder)).toEqual({ kind: "file", path: "notes/x.md" });
		expect(resolveFileLink("file:///home/user/work/a%20b.md", folder)).toEqual({ kind: "file", path: "a b.md" });
	});

	test("out of the folder is outside, wherever it points", () => {
		expect(resolveFileLink("../secrets.txt", folder)).toEqual({ kind: "outside", path: "/home/user/secrets.txt" });
		expect(resolveFileLink("/etc/passwd", folder)).toEqual({ kind: "outside", path: "/etc/passwd" });
		expect(resolveFileLink("/home/user/workshop/x.md", folder)).toEqual({ kind: "outside", path: "/home/user/workshop/x.md" });
		expect(resolveFileLink("~/.ssh/id_rsa", folder)).toEqual({ kind: "outside", path: "~/.ssh/id_rsa" });
		expect(resolveFileLink("/home/user/work", folder)).toEqual({ kind: "outside", path: "/home/user/work" });
	});

	test("a Markdown file's links start in its own folder, and still never leave the chat's", () => {
		expect(resolveFileLink("summary.csv", folder, "reports")).toEqual({ kind: "file", path: "reports/summary.csv" });
		expect(resolveFileLink("../docs/a.md", folder, "reports/q1")).toEqual({ kind: "file", path: "reports/docs/a.md" });
		expect(resolveFileLink("/home/user/work/x.md", folder, "reports")).toEqual({ kind: "file", path: "x.md" });
		expect(resolveFileLink("../../x.md", folder, "reports")).toEqual({ kind: "outside", path: "/home/user/x.md" });
	});
});

describe("a text's headings, for its anchors", () => {
	test("their words as read, outside code blocks", async () => {
		const { headingTexts } = await import("../qml/links.mjs");
		expect(headingTexts("# Guide\ntext\n## For **AI** agents ##\n```\n# not a heading\n```\n### Step 2 — `ssh` in\n#nope\n####   [Links](x.md) and snake_case_name")).toEqual([
			"Guide",
			"For AI agents",
			"Step 2 — ssh in",
			"Links and snake_case_name",
		]);
	});
});
