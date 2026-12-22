// Tool cards (qml/tools.mjs) against the web's own renderers: each call is rendered by the web's Summary and Body to
// static markup, and its visible text, whitespace aside, has to be the port's (`textOf`).
import { describe, expect, test } from "bun:test";
import { createElement } from "../../ui/node_modules/react";
import { renderToStaticMarkup } from "../../ui/node_modules/react-dom/server";
import { type GroupItem, leadTitle } from "../../ui/src/chat/rows";
import { ToolGroup } from "../../ui/src/chat/ToolGroup";
import { resolveToolRenderer } from "../../ui/src/vendor/collab-web/tool-render/registry";
import type { ToolRenderProps } from "../../ui/src/vendor/collab-web/tool-render/types";
import { groupHead, intentLabel, textOf, viewOf } from "../qml/tools.mjs";

type Block = { type: string; text?: string; data?: string; mimeType?: string };
type Result = { content: Block[]; details?: unknown; isError?: boolean };
type Call = { name: string; args: Record<string, unknown>; result?: Result };

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const text = (value: string, details?: unknown, isError?: boolean): Result => ({ content: [{ type: "text", text: value }], details, isError });
const lines = (n: number, word = "line") => Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join("\n");

const CALLS: Call[] = [
	// bash
	{ name: "bash", args: { command: "ls -la", cwd: "/home/someone/src/app" }, result: text("a\nb", { exitCode: 1, wallTimeMs: 1500 }, true) },
	{ name: "bash", args: { command: "make\n  test", env: { CI: "1", NAME: "two words" }, timeout: 30, pty: true, head: 5, tail: 9 }, result: text(lines(40), { wallTimeMs: 12, requestedTimeoutSeconds: 900 }) },
	{ name: "bash", args: { command: "sleep 9", async: true } },
	{ name: "bash", args: { command: "x" }, result: text("started\n[raw output: local://12.log]", { async: { state: "running", jobId: "bg_3" } }) },
	{ name: "bash", args: { command: 42 } },
	{ name: "bash", args: {}, result: { content: [{ type: "image", data: PNG, mimeType: "image/png" }, { type: "text", text: "\u001b[31mred\u001b[0m\tdone" }] } },
	// read
	{ name: "read", args: { path: "/home/someone/src/a.ts:50-100:raw" }, result: text(lines(30, "const x =")) },
	{ name: "read", args: { file_path: "src/b.py", offset: 10, limit: 5 }, result: text("print(1)", { resolvedPath: "/home/someone/src/b.py", conflictCount: 2, summary: { elidedSpans: 1 }, truncation: {} }) },
	{ name: "read", args: { path: "src/c.rs", sel: "conflicts" }, result: text("nope", { suffixResolution: { from: "src/c", to: "src/c.rs" } }, true) },
	{ name: "read", args: {} },
	// write
	{ name: "write", args: { path: "/home/someone/x.sh", content: "#!/bin/sh\necho hi\n" }, result: text("Wrote 2 lines", { madeExecutable: true, diagnostics: { server: "shellcheck", summary: "1 warning", messages: ["SC2086 quote it"], errored: false } }) },
	{ name: "write", args: { file_path: "a.json", content: lines(30) }, result: text("ok", { diagnostics: { summary: "2 errors", messages: ["e1", "e2"], errored: true } }) },
	// as a light window brings them (`lightEntry`): a long file as its start and its number of lines, an edit's lines
	// counted without its diff
	{ name: "write", args: { path: "src/long.ts", content: "const a = 1;", contentLines: 412 }, result: { content: [] } },
	{ name: "edit", args: { path: "src/long.ts" }, result: { content: [], details: { diffStats: { added: 12, removed: 3 } } } },
	{ name: "edit", args: { path: "src/long.ts" }, result: { content: [], details: { diffStats: { added: 12, removed: 3 } }, isError: true } },
	// wait (jobs, or a peer's message as irc)
	{ name: "wait", args: {}, result: text("snapshot text", { jobs: [
		{ id: "bg_1", type: "bash", status: "running", label: "make", durationMs: 75_000 },
		{ id: "Finder", type: "task", status: "completed", label: "Finder", resultText: "<task-result><output>\nfound it\n</output></task-result>", durationMs: 300 },
		{ id: "bg_2", type: "bash", status: "failed", intent: "Building", errorText: "exit 2", durationMs: 4200 },
		{ id: "bg_3", type: "bash", status: "cancelled", label: "" },
	], cancelled: [{ id: "bg_9", status: "not_found" }, { id: "bg_8", status: "cancelled" }] }) },
	{ name: "wait", args: {}, result: text("nothing", {}) },
	{ name: "wait", args: {}, result: text("got it", { waited: [{ from: "Finder", body: "done   now", replyTo: "m1" }, { from: "Other", body: "hi" }] }) },
	{ name: "wait", args: {}, result: text("got one", { waited: [{ from: "Finder", body: "only one" }] }) },
	// memory
	{ name: "reflect", args: { query: "What does   the user like?", context: "for the plan" }, result: text("Tea.") },
	{ name: "reflect", args: {}, result: { content: [], isError: true } },
	{ name: "retain", args: { items: [{ content: "  Likes\ttea  ", context: "chat" }, { content: "" }, { content: "Uses Qt" }, 4] }, result: text("2 memories stored.", { count: 2 }) },
	{ name: "retain", args: { items: [{ content: "x" }] }, result: text("", { count: 1 }) },
	{ name: "retain", args: { items: "bad" }, result: text("nope", undefined, true) },
	{ name: "recall", args: { query: "tea" }, result: text("Found 2 relevant memories (as of 2026-12-03 10:00 UTC):\n\n- Likes tea [world] (2026-11-01)\n\n- Drinks it hot") },
	{ name: "recall", args: { query: "coffee" }, result: text("No relevant memories found.") },
	{ name: "recall", args: {}, result: text("failed", undefined, true) },
	// yield, report_tool_issue
	{ name: "yield", args: { data: { ok: true, items: [1, 2] } }, result: text("Result submitted") },
	{ name: "yield", args: { result: "x" } },
	{ name: "report_tool_issue", args: { tool: "read", report: "It cut   the file" }, result: text("Reported") },
	{ name: "report_tool_issue", args: {} },
	// fetch
	{ name: "fetch", args: { url: "https://example.com/a", method: "post", raw: true, timeout: 20 }, result: text("# Title\nbody", {
		url: "https://example.com/a", finalUrl: "https://example.com/b", contentType: "text/html", method: "reader", truncated: true, notes: ["one", "", "two"],
	}) },
	{ name: "fetch", args: { path: "https://example.com" }, result: text("plain", { url: "https://example.com", finalUrl: "https://example.com" }) },
	{ name: "fetch", args: {} },
	// browser
	{ name: "browser", args: { action: "run", name: "docs", code: "await tab.goto(x)\n\n  ", app: { cdp_url: "http://127.0.0.1:9222", target: "t1" }, viewport: { width: 390, height: 844, scale: 3 }, kill: true }, result: { content: [{ type: "image", data: PNG, mimeType: "image/png" }, { type: "text", text: "ok" }], details: { url: "https://example.com/home/someone/x" } } },
	{ name: "puppeteer", args: { action: "close", all: true, app: { path: "/home/someone/chrome" } }, result: text("closed", { browser: "headless" }) },
	{ name: "browser", args: {}, result: text("?", { action: "open", name: "main" }) },
	// ask
	{ name: "ask", args: { html: '<form><fieldset><legend>Session &amp; store</legend><label><input type="radio" name="store" value="a"> A</label><input type="hidden" name="h"><input name=\'other\'></fieldset><fieldset><legend>Two</legend></fieldset></form>' } },
	{ name: "ask", args: { html: "<form><p>Pick one &#x2014; or <b>two</b></p><select name=\"s\"></select><textarea name=t></textarea></form>" } },
	{ name: "ask", args: { html: "<form>" }, result: text("Answered", { answers: [{ question: "Store", answer: "SQLite" }, { question: "Days", answer: "" }, { question: 3 }], timedOut: true }) },
	{ name: "ask", args: { html: "<p>Only words" }, result: text("Cancelled", undefined, true) },
	{ name: "ask", args: {} },
	// generate_image
	{ name: "generate_image", args: { subject: "A   cat", action: "sitting", scene: "", style: 5, aspect_ratio: "16:9", changes: ["redder", 3], input: [{ path: "/home/someone/in.png" }, { mime_type: "image/png" }, 7] }, result: text("Generated", {
		provider: "openai", model: "img-2", revisedPrompt: "A cat sitting", imagePaths: ["/home/someone/out.png", 9], images: [{ data: PNG, mimeType: "image/png" }],
	}) },
	{ name: "generate_image", args: { subject: 4 }, result: text("failed", undefined, true) },
	// ast_grep
	{ name: "ast_grep", args: { pat: ["console.log($A)", "debug($$$)"], path: '["src","/home/someone/lib"]', lang: "typescript", glob: "*.ts", sel: "1-9", skip: 2 }, result: text("src/a.ts:3 console.log(x)", {
		matchCount: 0, fileCount: 2, filesSearched: 40, limitReached: true, scopePath: "/home/someone/app", parseErrors: ["bad.ts: x", 4], parseErrorsTotal: 3,
	}) },
	{ name: "ast_grep", args: { pat: "fn $N()", path: "src" }, result: text("1 match", { matchCount: 1, fileCount: 1 }) },
	{ name: "ast_grep", args: {}, result: text("no pattern", { matchCount: 2 }, true) },
	// resolve / reject / propose
	{ name: "resolve", args: { action: "apply", reason: "Looks   right", extra: { n: 1, s: "two", e: "" } }, result: text("Applied", { sourceToolName: "ast_edit", label: "Rename x" }) },
	{ name: "reject", args: {}, result: text("Discarded", { reason: "wrong file" }) },
	{ name: "propose", args: { title: "The plan", planFilePath: "/w/PLAN.md" } },
	{ name: "resolve", args: { action: "discard" }, result: text("failed", undefined, true) },
	// goal
	{ name: "goal", args: { op: "create", objective: "Ship   it", token_budget: 250_000 }, result: text("Goal set", { op: "create", goal: { objective: "Ship it", status: "active", tokenBudget: 250_000, tokensUsed: 12_345, timeUsedSeconds: 7300 } }) },
	{ name: "goal", args: { op: "get" }, result: text("No goal", { op: "get" }) },
	{ name: "goal", args: { op: "complete" }, result: text("Done", { goal: { objective: "x", status: "complete", tokensUsed: 1_500_000 }, completionBudgetReport: "Used 1.5M" }) },
	{ name: "goal", args: { op: 3, token_budget: 999 } },
	// web_search
	{ name: "web_search", args: { query: "qt   quick", recency: "week", limit: 5, num_search_results: 8 }, result: text("Answer **here**", {
		response: { provider: "exa", model: "m", authMode: "api_key", usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30, searchRequests: 1 }, sources: [
			{ url: "https://www.Example.com/a?b", title: " A page ", ageSeconds: 7200 },
			{ url: "https://user@docs.qt.io:443/x", publishedDate: "2026-01-02" },
			{ title: "No address", ageSeconds: 40_000_000 },
			7,
		] },
		failures: [{ label: "brave", reason: "429" }, { label: 1 }],
	}) },
	{ name: "web_search", args: { query: "x" }, result: text("", { error: "all providers failed", response: { model: "solo", authMode: "oauth", sources: [] } }) },
	{ name: "web_search", args: {} },
	// ast_edit
	{ name: "ast_edit", args: { paths: ["src/a.ts", "", "/home/someone/b.ts"], ops: [{ pat: "foo($A)", out: "bar($A)" }, { pat: "drop()" }, { out: "x" }, 5] }, result: text("Replaced", {
		totalReplacements: 3, filesTouched: 2, filesSearched: 9, limitReached: true, scopePath: "/home/someone/app",
		fileReplacements: [{ path: "src/a.ts", count: 2 }, { path: "b.ts" }, { count: 1 }], parseErrors: ["c.ts: bad", ""], displayContent: "@@ a\n-foo(1)\n+bar(1)",
	}) },
	{ name: "ast_edit", args: { paths: ["one.rs"], ops: [{ pat: "a", out: "b" }] }, result: text("No replacements", { totalReplacements: 0, parseErrors: ["x"], parseErrorsTotal: 5 }) },
	{ name: "ast_edit", args: {}, result: text("bad args", { totalReplacements: 1 }, true) },
	// lsp
	{ name: "lsp", args: { action: "diagnostics", file: "src/a.ts", timeout: 30, apply: false, payload: '{"a":1}' }, result: text(`2 error(s), 1 warning(s)\n${Array.from({ length: 30 }, (_, i) => `src/a.ts:${i + 1}:4 [${i % 3 === 0 ? "Error" : i % 3 === 1 ? "warning" : "hint"}]   bad  thing ${i}`).join("\n")}`, { serverName: "tsserver" }) },
	{ name: "lsp", args: { action: "references", file: "*", symbol: "  value  ", line: 0 }, result: text(`3 reference(s)\nsrc/a.ts:1:2\nsrc/b.ts:3:4\n${"x.ts:9:9\n".repeat(30)}`) },
	{ name: "lsp", args: { action: "rename", line: 0, new_name: "next", query: "q", apply: true, file: 4, symbol: 5, timeout: "x" }, result: text("Renamed") },
	{ name: "lsp", args: { payload: 7 }, result: text("1 reference(s)\nsrc/z.ts:4:5", { action: "hover" }) },
	{ name: "lsp", args: { file: "", symbol: "" } },
	// debug
	{ name: "debug", args: { action: "launch", program: "/home/someone/app", args: ["--x", 2, "y"], adapter: "gdb", cwd: "/w", port: 0, allow_partial: false, timeout: 9, arguments: { stopOnEntry: true }, expression: "a + b" }, result: text("Launched", {
		snapshot: { id: 7, adapter: "gdb", status: "stopped", program: "/w/app", stopReason: "breakpoint", frameName: "main", source: { path: "/w/main.c" }, line: 12, column: 3, exitCode: 0, needsConfigurationDone: true },
	}) },
	{ name: "debug", args: { action: "set_breakpoint", file: "src/a.c", line: 4, condition: "x > 1" }, result: text("ok", { snapshot: { id: "s1", status: "", source: { path: "a.c" }, line: 5 } }) },
	{ name: "debug", args: { line: 0, expression: "x" }, result: text("1", { action: "evaluate" }) },
	{ name: "debug", args: { name: "frames" } },
	// github
	{ name: "github", args: { op: "search_issues", query: "crash  on start", repo: "o/r", limit: 5, labels: ["bug", 3, {}], body: "long\nbody", draft: false, empty: "", nested: { a: 1 }, nothing: null }, result: text("# Results", { repo: "o/r", headSha: "0123456789abcdef", runIds: [1, "x", 2], failedJobs: ["lint", 4], worktreePath: "/home/someone/wt", status: "", runId: 0 }) },
	{ name: "github", args: { op: "pr_checkout", pr: ["12", "https://github.com/o/r/pull/34", "feature-branch-with-a-very-long-name-indeed", "", "5"], repo: "o/r" }, result: text("Checked out", { checkouts: [{ prNumber: 12, branch: "b12", worktreePath: "/home/someone/wt12", reused: true }, { branch: "b2" }, 4] }) },
	{ name: "github", args: { op: "pr_create", fill: true } },
	{ name: "github", args: { op: "pr_create", title: "Add   it" } },
	{ name: "github", args: { op: "run_watch", branch: "main" }, result: text("watching", { watch: {
		repo: "o/r", state: "watching", headSha: "abcdef0123456789", note: "two runs",
		runs: [
			{ id: 9, workflowName: "CI", branch: "main", status: "in_progress", jobs: [
				{ id: 1, name: "build", conclusion: "success", durationSeconds: 40 }, { name: "test", conclusion: "failure" }, { status: "in_progress" }, { name: "queued" }, 3,
			] },
			{ displayTitle: "Release", headSha: "fedcba9876543210", conclusion: "cancelled", jobs: [] },
		],
		failedLogs: [{ jobName: "test", workflowName: "CI", runId: 9, tail: "boom\nfail" }, { jobName: "lint", available: false }, 5],
	} }) },
	{ name: "github", args: { op: "run_watch", run: "123" }, result: text("done", { watch: { repo: "o/r", mode: "run", run: { id: 123, workflowName: "CI", conclusion: "success", jobs: [] } } }) },
	{ name: "github", args: { op: "run_watch" }, result: text("none", { watch: { repo: "o/r" } }) },
	{ name: "github", args: {} },
	// eval (js, python, notebook)
	{ name: "eval", args: { language: "python", code: "print(1)\nprint(2)", title: "Sum", timeout: 30, reset: true }, result: text("1\n2", { cells: [{ index: 0, language: "python", output: "Before\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nmiddle {\"x\": 1} after\n\nPlain words here\n\nend", status: "ok", durationMs: 1234, views: [
		{ text: "| a | b |\n|---|---|\n| 1 | 2 |", view: { kind: "table", columns: [{ head: "a" }, { head: "b", numeric: true }], rows: [["1", 2]] } },
		{ text: "{\"x\": 1}", view: { kind: "json", value: { x: 1 } } },
		{ text: "Plain words here", view: { kind: "markdown", text: "Plain words here" } },
		{ text: "not there", view: { kind: "json", value: 1 } },
		{ text: "bad", view: { kind: "other" } },
	] }], notice: "Kernel restarted" }) },
	{ name: "js", args: { code: "throw 1" }, result: text("Error", { cells: [{ language: "js", output: "Uncaught 1", status: "error", exitCode: 1, durationMs: 40 }] }) },
	{ name: "python", args: { cells: [{ language: "py", code: "a = 1", title: "set", timeout: 5, reset: true }, { language: "ts", code: "b" }, 4] }, result: text("ok") },
	{ name: "notebook", args: { input: '*** Cell py:"Load" t:30s rst\nimport x\n\n*** End\n*** Cell js id:two 10s reset other words\nconsole.log(1)\n*** Cell\n\n' } },
	{ name: "eval", args: { input: "*** Begin JS\n*** Title: First\n*** Timeout: 5s\n*** Reset\nlet a\n*** End\n*** Begin\nb = 2\n" } },
	{ name: "eval", args: { input: 'x = 1\n===== js:"Second" t:5s rst =====\nlet y\n===== id:"Third" =====\nz\n' } },
	{ name: "eval", args: {}, result: text("Ran", { cells: [{ index: 0, title: "From details", code: "1 + 1", language: "ruby", output: "2" }] }) },
	{ name: "eval", args: { other: 1 }, result: { content: [{ type: "image", data: PNG, mimeType: "image/png" }, { type: "text", text: "plot" }] } },
	{ name: "write", args: { path: 3, content: 4 } },
	// glob / find
	{ name: "glob", args: { path: '["src/**/*.ts","/home/someone/docs/*.md"]', limit: 20, gitignore: false, hidden: false, timeout: 5 }, result: text("src/a.ts\nsrc/b.ts", { fileCount: 2, scopePath: "/home/someone", resultLimitReached: 2, missingPaths: ["/home/someone/gone"] }) },
	{ name: "find", args: { paths: ["*.md"] }, result: text("", { error: "bad glob", fileCount: 1 }) },
	{ name: "glob", args: { path: 5 } },
	// grep / search
	{ name: "grep", args: { pattern: "fn\\s+main", path: "src", glob: "*.rs", type: "rust", i: true, multiline: true, gitignore: false, skip: 3 }, result: text(lines(20, "src/main.rs:1:fn main"), { matchCount: 20, fileCount: 1, truncated: true, missingPaths: ["/home/someone/x"] }) },
	{ name: "search", args: { pattern: "x", paths: ["a", "b"] }, result: text("", { matchCount: 1, fileCount: 1, error: "regex error" }) },
	{ name: "grep", args: { pattern: 1 } },
	// edit / apply_patch
	{ name: "edit", args: { input: "[src/a.ts#1A2B]\nreplace 1..2\n+one\n[src/b.ts]\ninsert 3\n+two" }, result: text("ok", { diff: "@@ -1,2 +1,2 @@\n-old\n+new\n\n context", firstChangedLine: 1, path: "src/a.ts" }) },
	{ name: "edit", args: { input: "[src/a.ts#1A2B]\ndelete 4" }, result: text("No match at line 4\n  3 | a\n  4 | b", undefined, true) },
	{ name: "apply_patch", args: { input: "*** Begin Patch\n*** Update File: src/x.ts\n@@\n-a\n+b\n*** End Patch" }, result: text("Done", { perFileResults: [
		{ path: "src/x.ts", diff: "-a\n+b", firstChangedLine: 3, op: "update" },
		{ path: "/home/someone/y.ts", op: "create", diff: lines(50, "+new") },
		{ path: "z.ts", op: "delete", isError: true, errorText: "cannot delete" },
		{ path: "m.ts", move: "n.ts", diagnostics: { summary: "1 error", messages: ["TS1005"], errored: true } },
	] }) },
	{ name: "edit", args: { path: "q.ts", edits: [{ op: "replace", sel: "10-12" }, { path: "r.ts" }, 7] }, result: text("Applied") },
	{ name: "edit", args: { input: 9 } },
	{ name: "edit", args: { input: "just words" } },
	// todo
	{ name: "todo", args: { op: "init", list: [{ phase: "Build", items: ["Port renderers", "Draw cards"] }, { phase: "Check", items: ["Test"] }] }, result: text("ok", { phases: [
		{ name: "Build", tasks: [{ content: "Port renderers", status: "completed" }, { content: "Draw cards", status: "in_progress" }] },
		{ name: "Check", tasks: [{ content: "Test", status: "pending" }, { content: "Old", status: "abandoned" }] },
	] }) },
	{ name: "todo", args: { ops: [{ op: "done", task: "A" }, { op: "done", task: "B" }, { op: "append", phase: "P", items: ["x"] }, 3] }, result: text("failed", { phases: [] }, true) },
	{ name: "todo", args: {} },
	// task
	{ name: "task", args: { agent: "scout", context: "# Goal\nfind it", tasks: [{ id: "Finder", description: "Find   the thing", assignment: lines(9, "step"), isolated: true }, { description: "second" }] }, result: text("done", {
		totalDurationMs: 65_000,
		results: [
			{ id: "Finder", description: "Find the thing", exitCode: 0, tokens: 12_345, requests: 4, durationMs: 65_000, resolvedModel: "m1", output: "SYSTEM WARNING: Subagent exited without calling yield tool\n\nfound it", patchPath: "/tmp/p.patch" },
			{ id: "Parent.Child", exitCode: 0, error: "merge conflict", durationMs: 900, branchName: "b1", truncated: true },
			{ id: "C", aborted: true, abortReason: "stopped", durationMs: 5000 },
			{ id: "D", exitCode: 1, error: "boom", output: "trace" },
		],
	}) },
	{ name: "task", args: { resume: "Finder" }, result: text("", { progress: [
		{ id: "Finder", status: "running", description: "Looking", lastIntent: "Reading files", toolCount: 3, tokens: 900, durationMs: 4000 },
		{ id: "X.Y", status: "completed" },
		{ status: "queued" },
	] }) },
	{ name: "task", args: { id: "Solo", description: "one", assignment: "do it" }, result: text("plain result") },
	// anything else
	{ name: "mystery_tool", args: { a: 1, nested: { b: [1, 2] } }, result: text(lines(14)) },
	{ name: "mystery_tool", args: {} },
	{ name: "mystery_tool", args: { x: "y" }, result: { content: [{ type: "image", data: PNG, mimeType: "image/png" }], isError: true } },
];

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'", "&#39;": "'", "&nbsp;": " " };

/** What a reader sees of markup: its text, entities decoded, whitespace aside. */
function seen(html: string): string {
	return html
		.replace(/<[^>]*>/g, "")
		.replace(/&(?:amp|lt|gt|quot|nbsp|#x27|#39);/g, entity => ENTITIES[entity] ?? entity)
		.replace(/\s+/g, "");
}

/** The call as a Qt row carries it (`omp_core::view`): pictures, in the content and in `details.images`, as files. */
function asRow(call: Call) {
	const asFile = (block: Block) => ({ type: "image", mimeType: block.mimeType, src: "file:///cache/p.png" });
	const details = call.result?.details as { images?: unknown } | undefined;
	const result = call.result && {
		...call.result,
		content: call.result.content.map(block => (block.type === "image" ? asFile(block) : block)),
		details: Array.isArray(details?.images)
			? { ...details, images: details.images.map((image: Block) => (image.data ? { mimeType: image.mimeType, src: asFile(image).src } : image)) }
			: call.result.details,
	};
	return { name: call.name, args: call.args, intent: null, state: call.result ? "done" : "running", result: result ?? null };
}

describe("tool cards read as the web's", () => {
	for (const [index, call] of CALLS.entries()) {
		test(`${index}: ${call.name}`, () => {
			const renderer = resolveToolRenderer(call.name);
			const props = { name: call.name, args: call.args, result: call.result } as ToolRenderProps;
			const view = viewOf(asRow(call));
			expect(seen(textOf(view.summary))).toBe(seen(renderToStaticMarkup(createElement(renderer.Summary, props))));
			const body = renderer.Body ? renderToStaticMarkup(createElement(renderer.Body, props)) : "";
			expect(seen(textOf(view.body))).toBe(seen(body));
		});
	}
});

describe("a card's frame", () => {
	test("the intent is labelled by its words before the first colon", () => {
		expect(intentLabel("Reading the file: src/a.ts")).toBe("Reading the file");
		expect(intentLabel("Open http://x.y:80/z")).toBe("Open http://x.y:80/z");
		expect(intentLabel("Plain")).toBe("Plain");
	});

	test("a call's status follows its state and result", () => {
		const call = (state: string, result: Result | null) => viewOf({ name: "read", args: {}, intent: "Look: here", state, result }).status;
		expect(call("running", null)).toBe("run");
		expect(call("failed", text("x", undefined, true))).toBe("err");
		expect(call("done", text("x"))).toBe("ok");
		expect(viewOf({ name: "read", args: {}, intent: "Look: here", state: "done", result: null }).label).toBe("Look");
	});

	test("an old chat's write to xd:// is the inner tool's card", () => {
		const details = { xdev: { mode: "execute", tool: "read", args: { path: "src/a.ts" }, inner: { resolvedPath: "/w/src/a.ts" } } };
		const view = viewOf({ name: "write", args: { path: "xd://read" }, intent: null, state: "done", result: text("1 | a", details) });
		expect(view.name).toBe("xd://read");
		expect(textOf(view.summary)).toBe("src/a.ts");
		expect(textOf(view.body)).toContain("resolved/w/src/a.ts");
	});

	test("a bash result's tool commands follow it as cards, or as --help lines", () => {
		const details = { toolCommands: [
			{ tool: "read", mode: "execute", exitCode: 0, args: { path: "b.ts" } },
			{ tool: "grep", mode: "help", exitCode: 0 },
			{ tool: "lsp", mode: "execute", exitCode: 2, inner: { x: 1 } },
			{ tool: "bad", mode: "other", exitCode: 0 },
		] };
		const view = viewOf({ id: "c9", name: "bash", args: { command: "read b.ts" }, intent: null, state: "done", result: text("", details) });
		expect(view.commands.map((one: { help?: string; call?: { id: string; state: string } }) => one.help ?? `${one.call?.id} ${one.call?.state}`))
			.toEqual(["c9#0 done", "grep --help", "c9#2 failed"]);
		expect(viewOf(view.commands[0].call).status).toBe("ok");
		expect(viewOf(view.commands[2].call).status).toBe("err");
	});
});

type Active = { toolCallId: string; toolName: string; args: unknown; intent?: string };
type Group = { items: GroupItem[]; results: Record<string, boolean>; active: Active[]; busy?: boolean };

/** A group as the Qt row carries it (`omp_core::view`): each call as its card's call, the title from the last lead-in. */
function groupRow(group: Group) {
	const active = new Map(group.active.map((tool) => [tool.toolCallId, tool]));
	const lead = group.items.findLast((item) => item.kind === "lead");
	const items = group.items.map((item) => {
		if (item.kind !== "call") return item;
		const args = { ...(item.args as Record<string, unknown>) };
		const argIntent = typeof args.i === "string" ? args.i : undefined;
		delete args.i;
		const failed = group.results[item.id];
		const intent = [item.intent, active.get(item.id)?.intent, argIntent].map((one) => one?.trim()).find((one) => one);
		const state = failed !== undefined ? (failed ? "failed" : "done") : active.has(item.id) || item.pending ? "running" : "done";
		return { kind: "call", call: { id: item.id, name: item.name, args, intent: intent ?? null, state } };
	});
	return { key: "g", busy: group.busy === true, title: lead?.kind === "lead" ? leadTitle(lead.text) : null, items };
}

const call = (id: string, name: string, args: Record<string, unknown>, more: Partial<{ intent: string; pending: boolean }> = {}): GroupItem =>
	({ kind: "call", id, name, args, pending: more.pending ?? false, intent: more.intent });
const GROUPS: Group[] = [
	{ items: [{ kind: "lead", key: "l1", text: "Reading **files**:" }, call("a", "read", { path: "a.ts" }), { kind: "thinking", key: "t", text: "hm", redacted: false }, { kind: "lead", key: "l2", text: "Then [the docs](https://x.y):" }, call("b", "bash", { command: "ls" }), call("c", "read", { path: "c.ts" })], results: { a: false, b: true, c: false }, active: [] },
	{ items: [call("a", "read", { path: "a.ts" }), call("b", "bash", { command: "make", i: "Building it: all" })], results: { a: false }, active: [{ toolCallId: "b", toolName: "bash", args: { command: "make", i: "Building it: all" } }] },
	{ items: [call("a", "read", { path: "a.ts" }), call("b", "bash", { command: "make" })], results: { a: false }, active: [{ toolCallId: "b", toolName: "bash", args: { command: "make" } }] },
	{ items: [call("a", "read", { path: "a.ts" }), call("b", "grep", { pattern: "x", path: "src" }, { pending: true })], results: { a: false }, active: [] },
	{ items: [call("a", "edit", { path: "x" }, { intent: "Given words" }), call("b", "read", {})], results: { a: false }, active: [{ toolCallId: "b", toolName: "read", args: {}, intent: "From omp" }] },
	{ items: [call("a", "read", { path: "a" }), call("b", "bash", { command: "x" }), call("c", "read", { path: "b" }), call("d", "grep", { pattern: "y" }), call("e", "bash", { command: "z" })], results: { a: false, b: false, c: false, d: true, e: false }, active: [], busy: true },
];

describe("a group's head reads as the web's", () => {
	for (const [index, group] of GROUPS.entries()) {
		test(`group ${index}`, () => {
			const results = new Map(Object.entries(group.results).map(([id, isError]) => [id, { role: "toolResult", toolCallId: id, isError, content: [] }]));
			const active = new Map(group.active.map((tool) => [tool.toolCallId, tool]));
			const html = renderToStaticMarkup(createElement(ToolGroup, { groupKey: `g${index}`, items: group.items, results, active, host: undefined, busy: group.busy } as never));
			const head = groupHead(groupRow(group));
			expect(seen(head.name + textOf(head.words))).toBe(seen(html));
		});
	}

	test("its status: running while a call runs or omp works on, else failed or done", () => {
		expect(groupHead(groupRow(GROUPS[0])).status).toBe("err");
		expect(groupHead(groupRow(GROUPS[1])).status).toBe("run");
		expect(groupHead(groupRow(GROUPS[5])).status).toBe("run");
		expect(groupHead(groupRow({ ...GROUPS[5], busy: false })).status).toBe("err");
		expect(groupHead(groupRow({ items: [call("a", "read", {})], results: { a: false }, active: [] })).status).toBe("ok");
	});
});
