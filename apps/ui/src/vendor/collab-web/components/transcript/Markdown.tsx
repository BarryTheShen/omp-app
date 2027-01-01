import {
	chatOfAddress,
	chatsAsLinks,
	goesOnFrom,
	THREAD_ID_WORD,
	type ThreadId,
	type ThreadNames,
	threadIdAt,
	threadWords,
	withoutOpenThreadId,
	withThreadNames,
} from "@omp-app/contracts";
import type { MarkedExtension, RendererObject, Token, Tokens } from "@oh-my-pi/pi-utils/marked";
import { Marked, Renderer } from "@oh-my-pi/pi-utils/marked";
import {
	chartSize,
	chartSvg,
	figureKey,
	splitFigures,
	tableChart,
	type VisualFence,
	WEB_CHART_COLORS,
} from "@omp-app/visuals";
import { listMayContinueAt } from "@oh-my-pi/pi-utils/marked-list";
import type { ComponentType, MouseEvent, ReactNode } from "react";
import { createContext, memo, use, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { isFileHref, linkedFiles } from "./fileHref";
import { addressesOf, cutPictures, type TextPicture } from "./pictureText";
import { escapeHtml } from "../../lib/format";
import { highlightCode } from "../../tool-render/highlight";
import { mathExtension } from "./math";
import { withoutOpenFormula } from "./openFormula";
import { secretPlaceholderExtension } from "./secretPlaceholders";

/**
 * Opens a reply's link to a file (#17): the chat's pane gives it, and opens the file in the app's own viewer. Without
 * one (Markdown outside a chat) such a link does nothing, as the page has no address for a file of the folder.
 */
export const FileLinkContext = createContext<((href: string) => void) | null>(null);
/** omp-app: told the files a text on the screen links to, so that one is here before it is clicked; returns what lets go. */
export const FilesAheadContext = createContext<((hrefs: readonly string[]) => () => void) | null>(null);

/**
 * Writes a code block's text when its Copy is clicked: the browser's clipboard, unless the app gives its own (omp-app's
 * `writeClipboard`, which goes through the panel's host where the browser's clipboard refuses the page: VS Code's).
 */
export const CodeCopyContext = createContext<(text: string) => Promise<void>>((text) =>
	navigator.clipboard.writeText(text),
);

/** omp-app: opens the setup's review of a proposal block's text (`setup/proposal.ts`); null where nothing reviews it. */
export const SetupProposalContext = createContext<((text: string) => void) | null>(null);

/**
 * omp-app: shows a place a reply cites (`referenceOf`) where it lives: the lite view asks its host app to reveal it (a
 * block in SiYuan). Without one, the link goes to the system, whose SiYuan app opens `siyuan://` links.
 */
export const ReferenceContext = createContext<((uri: string) => void) | null>(null);

/**
 * omp-app: opens a Workbench thread an `omp-thread:<id>` link names (the daily briefing's titles): the dashboard opens it
 * in its Workbench. Without one, such a link is text.
 */
export const ThreadLinkContext = createContext<
	((id: string, chat?: string | null) => void) | null
>(null);

/**
 * omp-app: opens a chat a message names (`@Home servers`, an `omp-chat:<id>` link; `chatsAsLinks`). Without one, such a
 * link is text.
 */
export const ChatLinkContext = createContext<((chat: ThreadId) => void) | null>(null);

/**
 * omp-app: how the app draws a reply's figures (` ```mermaid `, ` ```svg `, ` ```ui `, ` ```widget `; its `visuals`
 * folder) and the pictures of the chat's folder, given at the page's root: their components, and the build-up of the
 * charts under tables drawn live. Without it (Markdown outside the app) a figure's fence shows as the code block it is,
 * a picture as a link.
 */
export interface FigureDrawing {
	/** `place`: where in the chat it stands, the same each time it is drawn; undefined for a text outside a reply. */
	readonly Figure: (props: { fence: VisualFence; streaming: boolean; place: string | undefined }) => ReactNode;
	/** A picture that stands on a line of its own (`cutPictures`). */
	readonly Picture: ComponentType<TextPicture>;
	/** Charts under tables in `root` (`[data-vc]`): those drawn live build up. `streaming`: the reply still streams. */
	readonly chartsDrawn: (root: Element, streaming: boolean) => void;
	/** A chart's room is held while its table streams (`tr-chart is-pending`). */
	readonly chartPending: () => void;
}

export const FigureContext = createContext<FigureDrawing | null>(null);

/** omp-app: a Workbench thread's link, `omp-thread:<its id>`. */
const THREAD_LINK = /^omp-thread:([A-Za-z0-9_-]{1,64})$/;

/**
 * omp-app: the Workbench threads the page knows, by id: a word, or a code span, that is one of their ids stands there as
 * that thread's name, a link to it (`omp-thread:<id>`), so a reply's "in thread mx7y5amsdbdvu2" says what it is about.
 * Any other word of letters and digits stays text. Null: no thread's id is looked for.
 */
export const ThreadNamesContext = createContext<ThreadNames | null>(null);

/** The threads `ThreadNamesContext` gave the render under way (marked's extensions see no context). */
let knownThreads: ThreadNames | null = null;

/** Renders with `known` as the threads whose ids are named (`ThreadNamesContext`); exported for the tests. */
export function withThreads<T>(known: ThreadNames | null, render: () => T): T {
	const before = knownThreads;
	knownThreads = known;
	try {
		return render();
	} finally {
		knownThreads = before;
	}
}

/** A link's own words are rendered: a thread's id in them stays text, never a link inside a link. */
let insideLink = 0;

const THREAD_WORD = new RegExp(THREAD_ID_WORD, "gu");

interface ThreadToken {
	readonly type: "threadId";
	readonly raw: string;
	readonly id: string;
	/** What stands there for the id. */
	readonly words: string;
}

const threadIdExtension: MarkedExtension = {
	extensions: [
		{
			name: "threadId",
			level: "inline",
			startFrom(source, from) {
				if (knownThreads === null || knownThreads.size === 0) return undefined;
				THREAD_WORD.lastIndex = from;
				for (let match = THREAD_WORD.exec(source); match !== null; match = THREAD_WORD.exec(source)) {
					if (knownThreads.has(match[0])) return match.index;
				}
				return undefined;
			},
			tokenizer(source, tokens): ThreadToken | undefined {
				if (knownThreads === null || knownThreads.size === 0) return undefined;
				const found = threadIdAt(source);
				if (found === null || !knownThreads.has(found.id)) return undefined;
				const before = tokens.map(({ raw }) => raw).join("");
				if (!found.inCode && goesOnFrom(before)) return undefined;
				const { id, raw } = found;
				const { words, also } = threadWords(id, knownThreads.get(id) ?? null, before, source.slice(raw.length));
				return { type: "threadId", raw: source.slice(0, raw.length + also), id, words };
			},
			renderer(token) {
				const { id, words, raw } = token as unknown as ThreadToken;
				const written = escapeHtml(raw).replace(/^(`+) ?([a-z0-9]+) ?\1/, "<code>$2</code>");
				if (insideLink > 0) return written;
				const name = knownThreads?.get(id) ?? null;
				const inner = words === id ? written : escapeHtml(words);
				const title = name === null ? "Open the thread" : `Open the thread: ${name}`;
				return `<a href="#" class="tr-thread" data-thread="${id}" title="${escapeHtml(title)}">${inner}</a>`;
			},
		},
	],
};

function unescapeHtml(raw: string): string {
	const parseCodePoint = (value: number): string => {
		if (Number.isFinite(value) && value >= 0 && value <= 0x10ffff) {
			try {
				return String.fromCodePoint(value);
			} catch {}
		}
		return "";
	};

	return raw.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#x[0-9a-fA-F]+);/gi, (match, entity) => {
		const lower = entity.toLowerCase();
		switch (lower) {
			case "nbsp":
				return " ";
			case "lt":
				return "<";
			case "gt":
				return ">";
			case "quot":
				return '"';
			case "apos":
				return "'";
			case "amp":
				return "&";
			default: {
				if (lower.startsWith("#x")) {
					return parseCodePoint(Number.parseInt(lower.slice(2), 16));
				}
				if (lower.startsWith("#")) {
					return parseCodePoint(Number(lower.slice(1)));
				}
				return match;
			}
		}
	});
}
function safeHref(href: string): string | null {
	const trimmed = href.trim();
	let protocol: string;
	try {
		// Resolve the scheme exactly as the browser will: the URL parser strips leading
		// C0 controls and embedded tab/newline that a text check would carry through.
		({ protocol } = new URL(trimmed, "https://relative.invalid/"));
	} catch {
		return null;
	}
	if (protocol === "https:" || protocol === "http:" || protocol === "mailto:") return trimmed;
	return null; // unknown scheme (javascript:, data:, …)
}

/** omp-app: a SiYuan block's id: its creation time to the second and seven letters or digits. */
const SIYUAN_BLOCK = /^siyuan:\/\/blocks\/(\d{14}-[a-z0-9]{7})\/?$/;

/**
 * omp-app: the place a link names when it is a reference a host app can show (`ReferenceContext`): a SiYuan block,
 * `siyuan://blocks/<id>`, as SiYuan writes its own links, or a passage of a web page, an http(s) address with a text
 * fragment (`#:~:text=…`, #149), which a browser's panel shows in the tab on that page. Null for any other link.
 */
export function referenceOf(href: string): string | null {
	const block = SIYUAN_BLOCK.exec(href.trim());
	if (block !== null) return `siyuan://blocks/${block[1]}`;
	const url = safeHref(href);
	return url !== null && /^https?:/i.test(url) && url.includes(":~:text=") ? url : null;
}

/**
 * omp-app: a heading's anchor as GitHub writes it (github-slugger): lower case, punctuation dropped (letters and
 * numbers of any script kept), spaces to hyphens. "For AI agents" → `for-ai-agents`, "中文" → `中文`. A repeated
 * heading's `-1`, `-2` is counted where a link is followed (`headingFor`), so a streamed block renders as the whole.
 */
export function headingSlug(text: string): string {
	return text
		.trim()
		.toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
		.replace(/ /g, "-");
}

/**
 * omp-app: which of the headings (their `headingSlug`s, in order) a `#fragment` link names, GitHub's way: a repeated
 * heading's anchor gets `-1`, `-2` in order. -1 when none.
 */
export function headingIndex(slugs: readonly string[], fragment: string): number {
	let wanted: string;
	try {
		wanted = decodeURIComponent(fragment).toLowerCase();
	} catch {
		wanted = fragment.toLowerCase();
	}
	const seen = new Map<string, number>();
	for (const [index, slug] of slugs.entries()) {
		const count = seen.get(slug) ?? 0;
		seen.set(slug, count + 1);
		if ((count === 0 ? slug : `${slug}-${count}`) === wanted) return index;
	}
	return -1;
}

/**
 * omp-app: the heading a `#fragment` link names (`headingIndex`), in the whole text `run` is of: one with a figure or a
 * picture in it is drawn in several runs (`Parts`), and its headings may stand in another.
 */
export function headingFor(run: Element, fragment: string): Element | null {
	const headings = [...(run.closest(".tr-mdx") ?? run).querySelectorAll("[data-heading]")];
	return headings[headingIndex(headings.map((each) => each.getAttribute("data-heading") ?? ""), fragment)] ?? null;
}

/** omp-app: tables that are the open end of a streaming text, their rows still coming (`renderStreamingMarkdown`). */
const openTables = new WeakSet<object>();

/** omp-app: the chart under a table with numbers, or its held room while the table streams; "" for any other table. */
function tableChartHtml(token: Tokens.Table): string {
	if (token.raw.length > 64_000) return "";
	// A thread's id stands in the chart as in its table: by its name.
	const words = (cell: Tokens.TableCell): string => withThreadNames(cell.text, (id) => knownThreads?.get(id));
	const chart = tableChart(
		token.header.map(words),
		token.rows.map((row) => row.map(words)),
	);
	if (chart === null) return "";
	if (openTables.has(token)) {
		const { width, height } = chartSize(chart);
		return `<figure class="tr-chart is-pending" style="aspect-ratio:${width}/${height}" aria-busy="true"><span>Drawing…</span></figure>\n`;
	}
	return `<figure class="tr-chart" data-vc="${figureKey("svg", token.raw)}">${chartSvg(chart, WEB_CHART_COLORS)}</figure>\n`;
}

const md = new Marked({
	gfm: true,
	renderer: {
		// Raw HTML tokens (block + inline both arrive here) are escaped, never emitted.
		html({ text }) {
			const cleaned = text.replace(/<\/?(?:advisory|span|text)\b(?:\s[^>]*)?\s*\/?>/gi, "");
			if (cleaned === "") return "";
			return escapeHtml(unescapeHtml(cleaned));
		},
		// omp-app: a heading carries its anchor (`headingSlug`), so a `#section` link can reach it.
		heading({ tokens, depth }) {
			const inner = this.parser.parseInline(tokens);
			const slug = headingSlug(unescapeHtml(inner.replace(/<[^>]*>/g, "")));
			return `<h${depth} data-heading="${escapeHtml(slug)}">${inner}</h${depth}>\n`;
		},
		link({ href, title, tokens }) {
			insideLink += 1;
			let inner: string;
			try {
				inner = this.parser.parseInline(tokens);
			} finally {
				insideLink -= 1;
			}
			// omp-app: a `#section` link goes to that heading of the same text (`clickIn`), in place, not to a new tab.
			if (href.trim().startsWith("#")) {
				const fragment = href.trim().slice(1);
				const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
				return `<a href="#${escapeHtml(fragment)}" data-anchor="${escapeHtml(fragment)}"${titleAttr}>${inner}</a>`;
			}
			// omp-app: a Workbench thread (`omp-thread:<id>`) opens where the page shows threads (`ThreadLinkContext`).
			const thread = THREAD_LINK.exec(href.trim());
			if (thread !== null) {
				const titleAttr = ` title="${escapeHtml(title || "Open the thread")}"`;
				return `<a href="#" class="tr-thread" data-thread="${escapeHtml(thread[1] ?? "")}"${titleAttr}>${inner}</a>`;
			}
			// omp-app: a chat a message names opens as from the chat list (`ChatLinkContext`).
			const chat = chatOfAddress(href.trim());
			if (chat !== null)
				return `<a href="#" class="tr-chat" data-chat="${escapeHtml(chat)}" title="${escapeHtml(title || "Open the chat")}">${inner}</a>`;
			// A path or `file:` names a file of the chat's folder: the page has no address for it, so the app opens it
			// in its own viewer, over its signed-in connection (#17). Nothing is shared on the network by a click.
			if (isFileHref(href)) {
				const named = href.trim();
				const titleAttr = ` title="${escapeHtml(title || `Open ${named} here`)}"`;
				return `<a href="#" data-file="${escapeHtml(named)}"${titleAttr}>${inner}</a>`;
			}
			// omp-app: a reference to a block in SiYuan is a chip the host app shows when clicked (`clickIn`).
			const reference = referenceOf(href);
			if (reference !== null) {
				const titleAttr = ` title="${escapeHtml(title || (reference.startsWith("siyuan:") ? "Show in SiYuan" : "Show on the page"))}"`;
				return `<a href="#" class="tr-ref" data-ref="${escapeHtml(reference)}"${titleAttr}>${inner}</a>`;
			}
			const url = safeHref(href);
			if (url === null) return inner;
			const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
			return `<a href="${escapeHtml(url)}"${titleAttr} target="_blank" rel="noopener">${inner}</a>`;
		},
		// An image is a link, never fetched by itself: a reply is shown with omp's Hide Secrets values filled in, so an
		// image address holding a placeholder would hand the secret to that server with no click. The folder's own, on
		// lines of their own, are drawn before they get here (`cutPictures`).
		image({ href, title, text }) {
			const label = escapeHtml(text.trim() === "" ? "Image" : `Image: ${text}`);
			if (isFileHref(href)) {
				const named = href.trim();
				const titleAttr = ` title="${escapeHtml(title || `Open ${named} here`)}"`;
				return `<a href="#" data-file="${escapeHtml(named)}"${titleAttr}>${label}</a>`;
			}
			const url = safeHref(href);
			if (url === null) return label;
			const titleAttr = ` title="${escapeHtml(title || url)}"`;
			return `<a href="${escapeHtml(url)}"${titleAttr} target="_blank" rel="noopener noreferrer">${label}</a>`;
		},
		// A code block, with a Copy button that `clickIn` handles; in code's colours where its language is known (#2801).
		// The setup's proposal (omp-app: `omp-app-setup`, `setup/proposal.ts`) also gets Review these settings.
		code({ text, lang, escaped }) {
			const language = (lang ?? "").match(/^\S*/)?.[0] ?? "";
			const body = `${text.replace(/\n$/, "")}\n`;
			const languageClass = language === "" ? "" : ` class="language-${escapeHtml(language)}"`;
			const html = escaped ? body : (highlightCode(body, language) ?? escapeHtml(body));
			const review =
				language === "omp-app-setup"
					? '<button type="button" class="tr-setup-review" data-setup-proposal>Review these settings</button>'
					: "";
			return `<div class="tr-code"><button type="button" class="tr-code-copy" data-copy-code aria-label="Copy code">Copy</button><pre><code${languageClass}>${html}</code></pre></div>${review}\n`;
		},
	// omp-app: typed here, so the phone app's TypeScript (an older one, `apps/native`) finds the methods' `this` too.
	} satisfies RendererObject,
	breaks: true,
});
md.use(mathExtension);
// omp-app: a table with numbers gets its chart under it (`tableChart`, drawn by `chartSvg`); while the table is the
// streaming text's open end (rows still coming, `openTables`), the chart's room is held instead. A renderer extension, as
// tables are not among the renderer's overridable methods.
md.use({
	extensions: [
		{
			name: "table",
			renderer(token) {
				const table = token as unknown as Tokens.Table;
				return Renderer.prototype.table.call(this.parser.renderer, table) + tableChartHtml(table);
			},
		},
	],
});
// After math: marked tries the newest extension first, and a Hide Secrets placeholder would read as an equation.
md.use(secretPlaceholderExtension);
md.use(threadIdExtension);

function renderMarkdown(text: string): string {
	try {
		return md.parse(text, { async: false });
	} catch {
		return escapeHtml(text);
	}
}

/**
 * One handler on the rendered Markdown, as its blocks are HTML, not React elements: a link to a file opens it through
 * `openFile` (#17), and a code block's Copy button copies the block's text with `copy`, the button saying so for a moment.
 */
function clickIn(
	event: MouseEvent<HTMLDivElement>,
	openFile: ((href: string) => void) | null,
	copy: (text: string) => Promise<void>,
	review: ((text: string) => void) | null,
	reveal: ((uri: string) => void) | null,
	openThread: ((id: string) => void) | null,
	openChat: ((chat: ThreadId) => void) | null,
): void {
	const target = event.target instanceof Element ? event.target : null;
	// omp-app: a Workbench thread's link opens it where the page shows threads.
	const thread = target?.closest("a[data-thread]");
	if (thread instanceof HTMLAnchorElement) {
		event.preventDefault();
		const id = thread.dataset.thread;
		if (id !== undefined) openThread?.(id);
		return;
	}
	const chat = target?.closest("a[data-chat]");
	if (chat instanceof HTMLAnchorElement) {
		event.preventDefault();
		if (chat.dataset.chat !== undefined) openChat?.(chat.dataset.chat as ThreadId);
		return;
	}
	// omp-app: a reference (`referenceOf`) goes to the host app that shows it, else to the system.
	const reference = target?.closest("a[data-ref]");
	if (reference instanceof HTMLAnchorElement) {
		event.preventDefault();
		const uri = reference.dataset.ref;
		if (uri === undefined) return;
		if (reveal !== null) reveal(uri);
		else window.open(uri, "_blank", "noopener");
		return;
	}
	const fileLink = target?.closest("a[data-file]");
	if (fileLink instanceof HTMLAnchorElement) {
		event.preventDefault();
		const href = fileLink.dataset.file;
		if (href !== undefined) openFile?.(href);
		return;
	}
	// omp-app: a `#section` link scrolls its own text to that heading; the page's address stays as it is.
	const anchor = target?.closest("a[data-anchor]");
	if (anchor instanceof HTMLAnchorElement) {
		event.preventDefault();
		headingFor(event.currentTarget, anchor.dataset.anchor ?? "")?.scrollIntoView({ block: "start", behavior: "smooth" });
		return;
	}
	// omp-app: the setup's proposal, its block just before the button.
	const proposal = target?.closest("button[data-setup-proposal]");
	if (proposal instanceof HTMLButtonElement) {
		review?.(proposal.previousElementSibling?.querySelector("code")?.textContent ?? "");
		return;
	}
	// omp-app: a formula's LaTeX, shown under it with Copy by a click on the formula (its Copy copies it).
	const copyTex = target?.closest("button[data-copy-tex]");
	if (copyTex instanceof HTMLButtonElement) {
		void copy(copyTex.parentElement?.querySelector("code")?.textContent ?? "").then(
			() => sayForAMoment(copyTex, "Copied"),
			() => sayForAMoment(copyTex, "Couldn't copy"),
		);
		return;
	}
	const formula = target?.closest(".katex");
	// A drag that selects part of a formula is a selection, not a click on it.
	if (formula instanceof HTMLElement && window.getSelection()?.isCollapsed !== false) {
		toggleTex(formula);
		return;
	}
	const button = target?.closest("button[data-copy-code]");
	if (!(button instanceof HTMLButtonElement)) return;
	const text = button.parentElement?.querySelector("code")?.textContent ?? "";
	void copy(text.replace(/\n$/, "")).then(
		() => sayForAMoment(button, "Copied"),
		() => sayForAMoment(button, "Couldn't copy"),
	);
}

/**
 * omp-app: shows a formula's LaTeX right after it, with a Copy button, or hides it again. KaTeX keeps the source in its
 * MathML's annotation, so the markup needs nothing more; a display formula gets it on a line of its own under it.
 */
export function toggleTex(formula: HTMLElement): void {
	const holder = formula.closest(".tr-math") ?? formula;
	const next = holder.nextElementSibling;
	if (next?.classList.contains("tr-tex-source")) {
		next.remove();
		return;
	}
	const tex = formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? "";
	if (tex === "") return;
	const source = document.createElement("span");
	source.className = "tr-tex-source";
	const code = document.createElement("code");
	code.textContent = tex;
	const copy = document.createElement("button");
	copy.type = "button";
	copy.dataset.copyTex = "";
	copy.className = "tr-code-copy";
	copy.setAttribute("aria-label", "Copy LaTeX");
	copy.textContent = "Copy";
	source.append(code, copy);
	holder.after(source);
}

function sayForAMoment(button: HTMLButtonElement, said: string): void {
	button.textContent = said;
	window.setTimeout(() => {
		button.textContent = "Copy";
	}, 1500);
}

type Part = { readonly kind: "figure"; readonly fence: VisualFence } | ReturnType<typeof cutPictures>[number];

/**
 * omp-app: a reply's parts, in order: its figures (`splitFigures`), its pictures (`cutPictures`), and the Markdown between,
 * each run with the addresses of the reply's links by reference (`addressesOf`).
 */
function partsOf(text: string, streaming: boolean): Part[] {
	const parts = splitFigures(text, streaming).flatMap((segment): Part[] =>
		segment.kind === "text" ? cutPictures(segment.text) : [segment],
	);
	const addresses = parts.length === 1 ? "" : addressesOf(text);
	if (addresses === "") return parts;
	return parts.map(part => (part.kind === "text" ? { ...part, text: addresses + part.text } : part));
}

/**
 * A reply's Markdown. omp-app: cut at its figures and pictures (`partsOf`): the Markdown runs are HTML as before, each
 * figure is drawn by a component of its own (`Figure`), so its source never shows in the reading flow.
 */
/** `streaming`: the text is still being written, its end open. `reply`: when the reply it is of began. */
export const Markdown = memo(function Markdown({
	text,
	streaming = false,
	reply,
}: {
	text: string;
	streaming?: boolean;
	reply?: number | undefined;
}): ReactNode {
	return <Parts text={text} streaming={streaming} reply={reply} />;
});

/** omp-app: a reply's parts drawn; `streaming`: the last run of Markdown is still being written. */
function Parts({
	text,
	streaming,
	reply,
}: {
	text: string;
	streaming: boolean;
	reply: number | undefined;
}): ReactNode {
	const drawing = use(FigureContext);
	const parts = useMemo(() => (drawing === null ? null : partsOf(text, streaming)), [text, streaming, drawing]);
	if (parts === null || drawing === null) return <MarkdownBlock text={text} streaming={streaming} />;
	const { Figure, Picture } = drawing;
	const only = parts.length === 1 ? parts[0] : undefined;
	if (only?.kind === "text") return <MarkdownBlock text={only.text} streaming={streaming} />;
	return (
		<div className="tr-mdx">
			{parts.map((part, index) => {
				// A reply's parts keep their order.
				if (part.kind === "figure") {
					const place = reply === undefined ? undefined : `${reply}:${index}`;
					return <Figure key={index} fence={part.fence} streaming={streaming} place={place} />;
				}
				if (part.kind === "picture") return <Picture key={index} href={part.href} alt={part.alt} />;
				return <MarkdownBlock key={index} text={part.text} streaming={streaming && index === parts.length - 1} />;
			})}
		</div>
	);
}

/**
 * One run of Markdown as HTML; a chart under a table in it builds up when drawn live (`stageCharts`). While it is
 * `streaming` its settled leading blocks are rendered once and reused, so each token re-parses only the open tail
 * instead of the whole growing block (`renderStreamingMarkdown`). It keeps its element as the text ends: the HTML of a
 * finished text is mostly what stood there, and then nothing is drawn again.
 */
const MarkdownBlock = memo(function MarkdownBlock({ text: given, streaming }: { text: string; streaming: boolean }): ReactNode {
	const text = chatsAsLinks(given);
	const known = use(ThreadNamesContext);
	const prefixRef = useRef(NO_PREFIX);
	const knownRef = useRef(known);
	const html = useMemo(() => {
		if (!streaming) return withThreads(known, () => renderMarkdown(text));
		// Other known threads: the frozen blocks were linked with the ones before.
		if (knownRef.current !== known) {
			knownRef.current = known;
			prefixRef.current = NO_PREFIX;
		}
		const shown = withoutOpenThreadId(withoutOpenFormula(text), known);
		const rendered = withThreads(known, () => renderStreamingMarkdown(shown, prefixRef.current));
		prefixRef.current = rendered.prefix;
		return rendered.html;
	}, [text, known, streaming]);
	const openFile = use(FileLinkContext);
	const copy = use(CodeCopyContext);
	const review = use(SetupProposalContext);
	const reveal = use(ReferenceContext);
	const openThread = use(ThreadLinkContext);
	const openChat = use(ChatLinkContext);
	const drawing = use(FigureContext);
	const ahead = use(FilesAheadContext);
	useEffect(() => {
		const files = ahead === null || streaming ? [] : linkedFiles(text);
		if (files.length > 0) return ahead?.(files);
	}, [ahead, text, streaming]);
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (drawing === null || root.current === null) return;
		if (streaming && html.includes("tr-chart is-pending")) drawing.chartPending();
		if (html.includes("data-vc=")) drawing.chartsDrawn(root.current, streaming);
	}, [html, drawing, streaming]);
	// biome-ignore lint/a11y/noStaticElementInteractions: it only takes clicks on links and the code blocks' Copy buttons, which take the keyboard themselves
	// biome-ignore lint/a11y/useKeyWithClickEvents: as above
	return <div ref={root} className="tr-md" onClick={(event) => clickIn(event, openFile, copy, review, reveal, openThread, openChat)} dangerouslySetInnerHTML={{ __html: html }} />;
});

/**
 * Rendered leading blocks of a streaming text: `source` is the (tab-expanded)
 * text they cover, ending on a stable block boundary, and `html` their markup.
 */
export interface FrozenMarkdownPrefix {
	readonly source: string;
	readonly html: string;
}

const NO_PREFIX: FrozenMarkdownPrefix = { source: "", html: "" };

/**
 * An own-line display-math opener. A closer appended later turns the text from
 * it on into one block across blank lines, so nothing at or past it freezes.
 */
const MATH_OPENER_LINE = /^ {0,3}(?:\$\$|\\\[)[ \t]*$/m;
/** A whitespace-only line from the sticky offset, capturing its terminator ("\n", or "" at end of text). */
const WHITESPACE_LINE = /[^\S\n]*(\n|$)/y;

/**
 * Number of leading `tokens` (lexed from `src`) that end on a stable block
 * boundary: a blank-line break that no append to `src` can move, so that
 * `lex(src) = lex(head) ++ lex(tail)` for the current text and every
 * append-only extension of it. 0 when there is none.
 */
function stableTokenCount(src: string, tokens: readonly Token[]): { count: number; end: number } {
	const opener = MATH_OPENER_LINE.exec(src);
	const mathLimit = opener === null ? src.length : opener.index;
	let pos = 0;
	let count = 0;
	let end = 0;
	for (let i = 0; i < tokens.length; i++) {
		const raw = tokens[i]!.raw;
		const tokenEnd = pos + raw.length;
		if (tokenEnd > mathLimit) break;
		// The break must be followed by real block content: at end of text the
		// next line is unknown; a leading space or newline, or a line of other
		// whitespace, joins the blank run in front of the cut.
		if (raw.endsWith("\n\n") && tokenEnd < src.length) {
			const next = src.charCodeAt(tokenEnd);
			WHITESPACE_LINE.lastIndex = tokenEnd;
			const prev = i > 0 ? tokens[i - 1] : undefined;
			if (
				next !== 0x20 &&
				next !== 0x0a &&
				WHITESPACE_LINE.exec(src) === null &&
				(prev?.type !== "list" || !listMayContinueAt(src, tokenEnd, prev.raw))
			) {
				count = i + 1;
				end = tokenEnd;
			}
		}
		pos = tokenEnd;
	}
	return { count, end };
}

/**
 * Renders streaming Markdown `text`, reusing `prefix` (the result of the
 * previous call for an earlier version of the text) when `text` extends it.
 * Only the text after the prefix is lexed and parsed; blocks of it that end on
 * a stable boundary join the returned prefix. The markup equals
 * `md.parse(text)` byte for byte: anything the split cannot reproduce exactly
 * (reference definitions, carriage returns) renders the whole text instead.
 */
export function renderStreamingMarkdown(
	text: string,
	prefix: FrozenMarkdownPrefix,
): { html: string; prefix: FrozenMarkdownPrefix } {
	// `\r` rewrites line structure under marked's normalization; bail out.
	if (text.includes("\r")) return { html: renderMarkdown(text), prefix: NO_PREFIX };
	// Tabs expand to four spaces (as marked's own normalization does), so token
	// raws tile `src` exactly.
	const src = text.includes("\t") ? text.replaceAll("\t", "    ") : text;
	const base = src.length > prefix.source.length && src.startsWith(prefix.source) ? prefix : NO_PREFIX;
	const rest = base.source.length === 0 ? src : src.slice(base.source.length);
	try {
		const tokens = md.lexer(rest);
		// omp-app: a table at the very end may still be getting rows: its chart waits (`tableChartHtml`).
		const lastToken = tokens[tokens.length - 1];
		if (lastToken?.type === "table") openTables.add(lastToken);
		// A reference definition resolves links anywhere, including the frozen
		// prefix, which was lexed without it; with no prefix, `tokens` already
		// lexed the whole text with its definitions.
		for (const _label in tokens.links) {
			return { html: base === NO_PREFIX ? md.parser(tokens) : renderMarkdown(text), prefix: NO_PREFIX };
		}
		const { count, end } = stableTokenCount(rest, tokens);
		if (count === 0) return { html: base.html + md.parser(tokens), prefix: base };
		const frozen: FrozenMarkdownPrefix = {
			source: src.slice(0, base.source.length + end),
			html: base.html + md.parser(tokens.slice(0, count)),
		};
		return { html: frozen.html + md.parser(tokens.slice(count)), prefix: frozen };
	} catch {
		return { html: renderMarkdown(text), prefix: NO_PREFIX };
	}
}
