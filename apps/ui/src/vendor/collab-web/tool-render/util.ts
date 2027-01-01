/**
 * Pure helpers shared by tool renderers. Host-agnostic; no DOM beyond
 * `globalThis` feature probes, no host package imports.
 */
import type { ToolResultImage, ToolResultLike } from "./types";

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** String passthrough; anything else (including null/undefined) → null. */
export function str(value: unknown): string | null {
	return typeof value === "string" ? value : null;
}

export function num(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Coerce unknown to a display string ("" for null/undefined). */
export function display(value: unknown): string {
	if (value == null) return "";
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	try {
		return JSON.stringify(value) ?? "";
	} catch {
		return String(value);
	}
}

/** Replace `/Users/<x>` / `/home/<x>` prefix with `~` for display. */
export function shortenPath(p: string): string {
	for (const prefix of ["/Users/", "/home/"]) {
		if (p.startsWith(prefix)) {
			const rest = p.slice(prefix.length);
			const slash = rest.indexOf("/");
			return slash < 0 ? "~" : `~${rest.slice(slash)}`;
		}
	}
	return p;
}

/**
 * Search scope for display: the current `path` argument (else the legacy
 * `paths`), normalized from a single string, a JSON-encoded string array
 * (`'["a.ts","b.ts"]'`), or an actual array into a flat `string[]`. Mirrors the
 * coding-agent `toPathList` so web cards render the same scope the tool searched.
 */
export function scopePaths(args: Record<string, unknown>): string[] {
	const raw = args.path ?? args.paths;
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
			try {
				const parsed: unknown = JSON.parse(trimmed);
				if (Array.isArray(parsed) && parsed.every((p): p is string => typeof p === "string")) {
					return parsed;
				}
			} catch {
				// Not valid JSON — treat the whole string as one path.
			}
		}
		return [raw];
	}
	if (Array.isArray(raw)) return raw.filter((p): p is string => typeof p === "string");
	return [];
}

export function truncate(s: string, maxLen = 100): string {
	return s.length <= maxLen ? s : `${s.slice(0, maxLen)}…`;
}

/** Collapse all whitespace runs to single spaces (for one-line summaries). */
export function normalizeWs(s: string): string {
	return s.replace(/\s+/g, " ").trim();
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Text content of an HTML fragment: tags dropped, common entities decoded, whitespace folded. */
export function htmlText(fragment: string): string {
	const decoded = fragment
		.replace(/<[^>]*>?/g, " ")
		.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
			if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? entity;
			const point = code[1] === "x" || code[1] === "X" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
			return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
		});
	return normalizeWs(decoded);
}

/**
 * Coarse outline of a (possibly still streaming) `ask` form without a DOM: fieldset
 * legends, else the captions and labels before its first control, plus how
 * many distinct named controls it has.
 */
export function formOutline(html: string): { headings: string[]; fields: number } {
	const names = new Set<string>();
	for (const match of html.matchAll(/<(input|select|textarea)\b([^>]*)>?/gi)) {
		const attrs = match[2] ?? "";
		if (/\btype\s*=\s*["']?(hidden|submit|button|reset|image)\b/i.test(attrs)) continue;
		const name = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
		const value = name?.[1] ?? name?.[2] ?? name?.[3];
		if (value) names.add(value);
	}
	const legends = [...html.matchAll(/<legend\b[^>]*>([\s\S]*?)(?:<\/legend>|$)/gi)]
		.map(match => htmlText(match[1] ?? ""))
		.filter(Boolean);
	if (legends.length > 0) return { headings: legends, fields: names.size };
	const first = /<(?:p|label|h[1-6])\b[^>]*>([\s\S]*?)(?:<(?:input|select|textarea|\/p|\/label|\/h[1-6])\b|$)/i.exec(
		html,
	);
	const caption = first ? htmlText(first[1] ?? "") : "";
	return { headings: caption ? [caption] : [], fields: names.size };
}

export function replaceTabs(s: string): string {
	return s.replace(/\t/g, "   ");
}

// Control Sequence Introducer + OSC escapes.
const ANSI_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;

export function stripAnsi(s: string): string {
	return s.replace(ANSI_RE, "");
}

const EXT_TO_LANG: Record<string, string> = {
	ts: "typescript",
	tsx: "typescript",
	mts: "typescript",
	cts: "typescript",
	js: "javascript",
	jsx: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	py: "python",
	rb: "ruby",
	rs: "rust",
	go: "go",
	java: "java",
	kt: "kotlin",
	swift: "swift",
	c: "c",
	h: "c",
	cpp: "cpp",
	cc: "cpp",
	hpp: "cpp",
	cs: "csharp",
	php: "php",
	sh: "bash",
	bash: "bash",
	zsh: "bash",
	fish: "bash",
	sql: "sql",
	html: "html",
	css: "css",
	scss: "scss",
	less: "less",
	json: "json",
	jsonc: "json",
	json5: "json",
	yaml: "yaml",
	yml: "yaml",
	toml: "ini",
	ini: "ini",
	xml: "xml",
	svg: "xml",
	md: "markdown",
	mdx: "markdown",
	dockerfile: "dockerfile",
	lua: "lua",
	zig: "zig",
	diff: "diff",
	patch: "diff",
};

export function languageFromPath(filePath: string): string | null {
	const base = filePath.split("/").pop() ?? "";
	if (/^dockerfile$/i.test(base)) return "dockerfile";
	const ext = base.split(".").pop()?.toLowerCase() ?? "";
	return EXT_TO_LANG[ext] ?? null;
}

/** Joined text blocks of a tool result ("" when absent). */
export function resultTextOf(result: ToolResultLike | undefined): string {
	if (!result) return "";
	const parts: string[] = [];
	for (const block of result.content) {
		if (block.type === "text" && typeof (block as { text?: unknown }).text === "string") {
			parts.push((block as { text: string }).text);
		}
	}
	return parts.join("\n");
}

/** The pictures of a result; of a film that went to the model as itself, the sheet of its frames (omp-app). */
export function resultImagesOf(result: ToolResultLike | undefined): ToolResultImage[] {
	if (!result) return [];
	const images: ToolResultImage[] = [];
	for (const block of result.content) {
		const picture = block.type === "video" ? (block as { preview?: unknown }).preview : block;
		if (!isRecord(picture)) continue;
		const img = picture as Partial<ToolResultImage>;
		if (img.type === "image" && typeof img.data === "string" && typeof img.mimeType === "string") {
			images.push(img as ToolResultImage);
		}
	}
	return images;
}

/** `result.details` when it is a plain object; renderers narrow field-by-field. */
export function detailsRecord(result: ToolResultLike | undefined): Record<string, unknown> | null {
	return result && isRecord(result.details) ? result.details : null;
}

/** Compact one-line JSON digest of arbitrary args (generic summary fallback). */
export function argsDigest(args: unknown, maxLen = 96): string {
	if (args == null) return "";
	if (isRecord(args) && Object.keys(args).length === 0) return "";
	return truncate(normalizeWs(display(args)), maxLen);
}

/** Which subagent a call of `subagent_tell` or `subagent_stop` is for, and what it is told. */
export function subagentLine(args: Record<string, unknown>): string {
	return truncate(normalizeWs([str(args.id), str(args.message)].filter(Boolean).join(" · ")), 96);
}

/** What stands between what a step of `browser_do` does and the thing it does it to. */
const STEP_WORDS: Record<string, string> = { type: "into", pick: "in", press: "in", upload: "to" };

/** One step of `browser_do` in words: "type “tea” into e3". */
export function browserStep(step: unknown): string {
	if (!isRecord(step)) return "?";
	const does = str(step.do) ?? "?";
	const text = str(step.text);
	const seconds = num(step.seconds);
	const on = str(step.on)?.replace(/^text=(.*)$/s, "“$1”");
	const files = Array.isArray(step.files) ? step.files.map(file => String(file).split("/").at(-1)) : [];
	return [
		does.replace("_", " "),
		text === null ? "" : `“${truncate(normalizeWs(text), 40)}”`,
		files.join(", "),
		on === undefined ? "" : `${STEP_WORDS[does] ?? ""} ${on}`.trim(),
		seconds === null ? "" : `${seconds} s`,
	]
		.filter(Boolean)
		.join(" ");
}

/** A call of one of the browser's tools (`browser_*`) in a line. */
export function browserLine(name: string, args: Record<string, unknown>): string {
	const words = (keys: string[]): string => keys.flatMap(key => str(args[key]) ?? []).join(" ");
	const close = Array.isArray(args.close) ? `close ${args.close.join(", ")}` : "";
	const use = str(args.use) === null ? "" : `use ${args.use}`;
	const line =
		name === "browser_do"
			? (Array.isArray(args.steps) ? args.steps : []).map(browserStep).join(" · ")
			: name === "browser_tabs"
				? [close, use, words(["find"])].filter(Boolean).join(" · ")
				: words(["url", "tab", "as", "part", "code"]);
	return truncate(normalizeWs(line), 120);
}
