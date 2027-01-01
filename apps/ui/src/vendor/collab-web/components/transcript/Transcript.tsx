import type {
	AssistantMessage,
	ImageContent,
	SessionEntry,
	TextContent,
	ToolResultMessage,
} from "@omp-app/contracts/chat";
import { AtSign, Check, ChevronRight, CircleStop, Eye, X } from "lucide-react";
import type { ReactNode } from "react";
import { Fragment, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { silentAbort, stopReason } from "../../lib/abort";
import { thinkingKey, useFold } from "../../lib/fold";
import type { ActiveTool, ConnectionPhase } from "../../lib/types";
import {
	partOf,
	readNotice,
	readThinking,
	type ThinkingFrom,
	thinkingFrom,
	useWhole,
	WholeEntryContext,
} from "../../lib/whole";
import { fmtTokens } from "../../lib/format";
import {
	chatOfAddress,
	describeHostContext,
	type SentFile,
	type SentHostContext,
	type SentMentions,
	splitAppNotice,
	splitAttached,
	splitHostContext,
	withChatLinks,
} from "@omp-app/contracts";
import { withoutWait } from "@omp-app/contracts/chat-host";
import { contentText, deliveredText, describeNotice, jobRows, noticeFolds, noticeStart } from "../../lib/notices";
import { ResultImages, type ToolRenderHost } from "../../tool-render";
import { Markdown } from "./Markdown";
import { ToolCard } from "./ToolCard";
import "./transcript.css";
import { useThreadsNamed } from "./threadNames";

export interface TranscriptProps {
	entries: readonly SessionEntry[];
	stream: AssistantMessage | null;
	streamDone: boolean;
	activeTools: ReadonlyMap<string, ActiveTool>;
	working: boolean;
	compact?: boolean; // dense variant for the agent drawer
	/** Sub-session drill-down capabilities forwarded to tool renderers. */
	host?: ToolRenderHost;
	/** Main connection phase; absent for the agent drawer's compact transcript. */
	phase?: ConnectionPhase;
}

interface ScrollGeometry {
	scrollTop: number;
	readonly scrollHeight: number;
	readonly clientHeight: number;
}

interface TailLock {
	current: boolean;
}

/** Scroll to the tail while locked; `force` re-arms the lock for a `live` transition. */
export function followTranscriptTail(element: ScrollGeometry, lock: TailLock, force = false): void {
	if (force) lock.current = true;
	if (lock.current) element.scrollTop = element.scrollHeight;
}

/** Re-derive the lock from current scroll geometry (locked within 40px of the bottom). */
export function updateTranscriptTailLock(element: ScrollGeometry, lock: TailLock): void {
	lock.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 40;
}

export function Row({
	kind,
	gutter,
	title,
	above,
	below,
	children,
}: {
	kind: "user" | "assistant" | "custom" | "marker";
	gutter: ReactNode;
	title?: string;
	/** omp-app: drawn over the body, outside it (a sent message's tag for what was open, as Notion tags its page). */
	above?: ReactNode;
	/** omp-app: drawn under the body, outside it (a sent message's pictures). */
	below?: ReactNode;
	/** The body; none (null) leaves the row without one, as a message of pictures alone. */
	children: ReactNode;
}): ReactNode {
	return (
		<div className={`tr-row tr-row--${kind}`}>
			{above}
			<div className="tr-gutter" title={title}>
				{gutter}
			</div>
			{children !== null && <div className="tr-body">{children}</div>}
			{below}
		</div>
	);
}

/**
 * omp-app: a sent message's pictures, under its bubble and outside it, each named as the message's text names it
 * (`[Image #N]`, omp's marker for its Nth picture), so "Image 2" in the text is the one captioned Image 2.
 */
function SentImages({ images }: { images: readonly ImageContent[] }): ReactNode {
	return (
		<ul className="tr-sent-imgs" aria-label="Pictures sent with the message">
			{images.map((image, index) => (
				<li key={index}>
					<figure className="tr-sent-img">
						<img
							className="tr-msg-img"
							src={`data:${image.mimeType};base64,${image.data}`}
							alt={`Image ${index + 1}`}
						/>
						<figcaption>Image {index + 1}</figcaption>
					</figure>
				</li>
			))}
		</ul>
	);
}

export function ThinkingBlock({
	text,
	redacted,
	cutFrom,
	foldKey,
}: {
	text: string;
	redacted?: boolean;
	/** omp-app: by which it stays open (`thinkingKey`). */
	foldKey?: string;
	/** omp-app: the window brought this thinking cut (`thinkingCut`): its entry and its place among the reply's parts. */
	cutFrom?: ThinkingFrom;
}): ReactNode {
	// omp-app: a pane's Alt+T shows or hides every thinking block; one drawn later starts as the last request said.
	const [open, toggle] = useFold("thinking", foldKey);
	// omp-app: an opened block whose thinking came cut reads its whole entry once, and shows its text.
	const wholeOf = useContext(WholeEntryContext);
	const thought = useWhole(
		"thinking",
		text,
		cutFrom !== undefined,
		open,
		wholeOf === null || cutFrom === undefined ? null : readThinking(wholeOf, cutFrom),
	);
	return (
		<div className="tr-think">
			<button type="button" className="tr-think-head" aria-expanded={open} onClick={toggle}>
				<ChevronRight size={11} className={`tr-chev${open ? " tr-chev--open" : ""}`} />
				thinking{redacted ? " · redacted" : ""}
			</button>
			{open && <div className="tr-think-body">{redacted ? "(redacted by provider)" : wholeWords(thought)}</div>}
		</div>
	);
}

/** omp-app: an opened text that came cut: its words once read, the start it came with and "Reading…" until then. */
function wholeWords({ value, state }: { value: string; state: "whole" | "reading" | "failed" }): string {
	if (state === "whole") return value;
	const wait = state === "failed" ? "Could not load the rest. Close and open it to try again." : "Reading…";
	return value === "" ? wait : `${value}…\n\n${wait}`;
}

/** omp-app: a notice's text and details, read whole once it is open when the window brought its start (`contentCut`). */
function useNotice(content: NoticeContent, details: unknown, open: boolean, cutEntry: string | undefined) {
	const wholeOf = useContext(WholeEntryContext);
	const notice = useWhole(
		"notice",
		{ content, details },
		cutEntry !== undefined,
		open,
		wholeOf === null || cutEntry === undefined ? null : readNotice(wholeOf, cutEntry),
	);
	return {
		state: notice.state,
		content: notice.value.content as NoticeContent,
		details: notice.value.details,
	};
}

type NoticeContent = string | readonly (TextContent | ImageContent)[];

/** omp-app: an entry's id when its notice came cut, for `useNotice`. */
const noticeCut = (entryId: string, notice: object): string | undefined =>
	"contentCut" in notice ? entryId : undefined;

/**
 * A job's row after its mark: its words and type, then its name and what is known of its end. In a column too narrow for
 * one line the second half goes under the first, as a whole. (The spaces are for the button's name.)
 */
function JobWords({
	text,
	type,
	name,
	notes,
}: {
	text: string;
	type?: string;
	name: string;
	notes: readonly (string | undefined)[];
}): ReactNode {
	return (
		<span className="tr-job-words">
			<span className="tr-job-text">
				{text}
				{type !== undefined && <> <span className="tr-job-dim">[{type}]</span></>}
			</span>{" "}
			<span>
				<span className="tr-job-id">{name}</span>
				{notes.map(note => note !== undefined && <Fragment key={note}> <span className="tr-job-dim">({note})</span></Fragment>)}
			</span>
		</span>
	);
}

/**
 * omp-app: a background job that finished, as omp's terminal draws it (`buildAsyncResultBlock`): one row per job, and the
 * row folds out what the job delivered (omp hands that to the model, so the terminal does not show it): its text and the
 * pictures it made.
 */
function JobNotice({
	noticeId,
	cutEntry,
	...given
}: {
	noticeId: string;
	details: unknown;
	content: NoticeContent;
	cutEntry?: string;
}): ReactNode {
	const [open, toggle] = useFold("tools", `notice:${noticeId}`);
	const { content, details, state } = useNotice(given.content, given.details, open, cutEntry);
	const delivered = wholeWords({ value: deliveredText(content), state });
	return (
		<div className="tr-job" data-custom-type="async-result">
			<button type="button" className="tr-job-head" aria-expanded={open} onClick={toggle}>
				<ChevronRight size={11} className={`tr-chev${open ? " tr-chev--open" : ""}`} />
				<span className="tr-job-rows">
					{jobRows(details, content).map(row => (
						<span key={row.jobId} className={`tr-job-row tr-job-row--${row.tone}`}>
							{row.tone === "err" ? (
								<X size={12} aria-hidden />
							) : row.tone === "ok" ? (
								<Check size={12} aria-hidden />
							) : (
								<CircleStop size={12} aria-hidden />
							)}
							<JobWords text={row.text} type={row.type} name={row.jobId} notes={[row.duration]} />
						</span>
					))}
				</span>
			</button>
			{open && delivered !== "" && <pre className="tr-job-body">{delivered}</pre>}
			{open && typeof content !== "string" && <ResultImages result={{ content }} />}
		</div>
	);
}

/** Markdown + image thumbnails for user / custom message content. */
function MsgContent({ content }: { content: string | readonly (TextContent | ImageContent)[] }): ReactNode {
	if (typeof content === "string") return <Markdown text={content} />;
	return (
		<>
			{content.map((block, i) => {
				switch (block.type) {
					case "text":
						return <Markdown key={i} text={block.text} />;
					case "image":
						return (
							<img
								key={i}
								className="tr-msg-img"
								src={`data:${block.mimeType};base64,${block.data}`}
								alt="attachment"
							/>
						);
					default:
						return null;
				}
			})}
		</>
	);
}

type UserContent = string | readonly (TextContent | ImageContent)[];

/**
 * omp-app: the files a message names (`lib/attached.ts`, #2830), what was open in the app that embeds the panel
 * (`withHostContext`) and what it mentioned (`withMentions`), taken off its last text, and the message without them. The
 * chats it names are links in its text, not among the others.
 */
function withoutAdded(content: UserContent): {
	content: UserContent;
	files: readonly SentFile[];
	context: SentHostContext | null;
	mentions: SentMentions | null;
} {
	const split = (message: string) => {
		const { text: rest, context, mentions } = splitHostContext(message);
		const items = mentions?.items.filter(({ uri }) => uri === undefined || chatOfAddress(uri) === null) ?? [];
		return {
			...splitAttached(withChatLinks(rest, mentions)),
			context,
			mentions: mentions === null || items.length === 0 ? null : { ...mentions, items },
		};
	};
	if (typeof content === "string") {
		const { text, files, context, mentions } = split(content);
		return { content: text, files, context, mentions };
	}
	const last = content.findLastIndex(block => block.type === "text");
	const block = content[last];
	if (block?.type !== "text") return { content, files: [], context: null, mentions: null };
	const { text, files, context, mentions } = split(block.text);
	if (text === block.text) return { content, files, context, mentions };
	return {
		content:
			text === ""
				? content.filter((_, index) => index !== last)
				: content.map((part, index) => (index === last ? { ...block, text } : part)),
		files,
		context,
		mentions,
	};
}

/**
 * omp-app: over the message, quiet tags for what was added to it (as Notion tags the page it read), not inside it: what
 * was open in the app that embeds the panel, and each page or block it mentioned, its address in a tip.
 */
function SentContext({
	context,
	mentions,
}: {
	context: SentHostContext | null;
	mentions: SentMentions | null;
}): ReactNode {
	return (
		<ul
			className="tr-above"
			aria-label={context !== null ? `Sent with what was open in ${context.host}` : "Sent with what it mentions"}
		>
			{context !== null && (
				<li className="tr-context" title={context.uri ?? context.title}>
					<Eye size={13} aria-hidden />
					<span className="tr-context-name">{describeHostContext(context)}</span>
				</li>
			)}
			{mentions?.items.map((item, index) => (
				<li key={`${index} ${item.uri ?? item.title}`} className="tr-context" title={item.uri ?? item.title}>
					<AtSign size={13} aria-hidden />
					<span className="tr-context-name">{item.title}</span>
				</li>
			))}
		</ul>
	);
}

export function AssistantBody({
	message,
	results,
	active,
	pending,
	host,
	entryId,
}: {
	message: AssistantMessage;
	/** omp-app: the saved entry the message is (none while it streams), for parts a window brought cut. */
	entryId?: string;
	results: ReadonlyMap<string, ToolResultMessage>;
	active: ReadonlyMap<string, ActiveTool>;
	/** Still streaming — suppress stop-reason chips on the partial message. */
	pending: boolean;
	host?: ToolRenderHost;
}): ReactNode {
	const blocks = message.content.map((block, i) => {
		switch (block.type) {
			case "thinking":
				return (
					<ThinkingBlock
						key={i}
						foldKey={thinkingKey(message, partOf(block, i))}
						text={block.thinking}
						cutFrom={thinkingFrom(block, entryId, i)}
					/>
				);
			case "redactedThinking":
				return <ThinkingBlock key={i} foldKey={thinkingKey(message, partOf(block, i))} text="" redacted />;
			case "text":
				// omp-app: one component, so the text keeps its elements as the reply ends.
				return <Markdown key={i} text={block.text} streaming={pending} reply={message.timestamp} />;
			case "toolCall": {
				const act = active.get(block.id);
				const result = results.get(block.id);
				const args = act?.args ?? block.arguments;
				return (
					<ToolCard
						key={block.id}
						toolCallId={block.id}
						name={block.name}
						intent={block.intent ?? act?.intent}
						args={args}
						argsCut={act === undefined && "argsCut" in block}
						result={result}
						host={host}
						running={!result && (act !== undefined || pending)}
						partialResult={act?.partialResult}
					/>
				);
			}
			default:
				return null;
		}
	});
	const stop = message.stopReason;
	const failed = !pending && (stop === "error" || stop === "aborted") && !silentAbort(message);
	const why = stop === "aborted" ? stopReason(message) : withoutWait(message.errorMessage ?? "");
	return (
		<>
			{blocks}
			{failed && (
				<div className="tr-stop">
					<span className={`tr-chip ${stop === "error" ? "tr-chip--err" : "tr-chip--warn"}`}>
						{stop === "error" ? stop : "Stopped"}
					</span>
					{why !== undefined && why !== "" && <span className="tr-stop-msg">{why}</span>}
				</div>
			)}
		</>
	);
}

interface EntryRowProps {
	entry: SessionEntry;
	results: ReadonlyMap<string, ToolResultMessage>;
	active: ReadonlyMap<string, ActiveTool>;
	host?: ToolRenderHost;
}

/** Re-render only when the entry itself or one of its tool pairings changed. */
function entryRowEqual(prev: EntryRowProps, next: EntryRowProps): boolean {
	if (prev.entry !== next.entry || prev.host !== next.host) return false;
	const e = next.entry;
	if (e.type !== "message" || e.message.role !== "assistant") return true;
	for (const block of e.message.content) {
		if (block.type !== "toolCall") continue;
		if (prev.results.get(block.id) !== next.results.get(block.id)) return false;
		if (prev.active.get(block.id) !== next.active.get(block.id)) return false;
	}
	return true;
}

/**
 * omp-app: a message omp shows (`display`), drawn the same from the file (`custom_message`) and from the live stream
 * (a `custom` message, before the file holds it): a finished background job as omp's row, the others from their details
 * as omp's terminal and the old UI drew them (#2827): an IRC message as who wrote it and what it says, not the envelope
 * omp gives the model. A kind it does not know shows its type and its text, without omp's tag.
 */
function CustomBody({
	customType,
	...notice
}: {
	customType: string;
	/** Its entry's id, by which it stays open. */
	noticeId: string;
	details: unknown;
	content: NoticeContent;
	/** The entry to read it whole from, when the window brought its start only (`contentCut`). */
	cutEntry?: string;
}): ReactNode {
	if (customType === "async-result") return <JobNotice {...notice} />;
	return <Note customType={customType} {...notice} />;
}

/**
 * omp-app: one of omp's messages from its details. One longer than a short line (an agent's message, a Workbench
 * notice) starts folded: its heading and its line (`noticeStart`), a button that opens the rest and folds it again; the
 * pane's fold of tool output (`FoldContext.tools`) opens and folds it too. A short one shows whole.
 */
function Note({
	customType,
	noticeId,
	cutEntry,
	...given
}: {
	customType: string;
	noticeId: string;
	details: unknown;
	content: NoticeContent;
	cutEntry?: string;
}): ReactNode {
	const [open, toggle] = useFold("tools", `notice:${noticeId}`);
	const { content, details, state } = useNotice(given.content, given.details, open, cutEntry);
	const note = describeNotice(customType, details, contentText(content));
	const images = typeof content === "string" ? [] : content.filter(block => block.type === "image");
	const folds = noticeFolds(note);
	const named = useThreadsNamed();
	return (
		<div className="tr-custom" data-custom-type={customType}>
			{!note.known && <span className="tr-chip">{customType}</span>}
			{folds ? (
				<button type="button" className="tr-note-toggle" aria-expanded={open} onClick={toggle}>
					<ChevronRight size={11} className={`tr-chev${open ? " tr-chev--open" : ""}`} />
					<span className="tr-note-head">{note.heading ?? "Message"}</span>
					{!open && <span className="tr-note-start">{named(noticeStart(note.body))}</span>}
				</button>
			) : (
				note.heading !== undefined && <span className="tr-note-head">{note.heading}</span>
			)}
			{note.rows.length > 0 && (
				<span className="tr-job-rows">
					{note.rows.map((row, i) => (
						<span key={i} className={`tr-job-row tr-job-row--${row.tone}`}>
							{row.tone === "err" ? <X size={12} aria-hidden /> : <Check size={12} aria-hidden />}
							<JobWords
								text={row.text}
								name={row.name}
								notes={[row.exit === undefined ? undefined : `exit ${row.exit}`, row.duration]}
							/>
						</span>
					))}
				</span>
			)}
			{note.body !== "" && (!folds || open) && <Markdown text={wholeWords({ value: note.body, state })} />}
			{images.length > 0 && <MsgContent content={images} />}
		</div>
	);
}

export const EntryRow = memo(function EntryRow({ entry, results, active, host }: EntryRowProps): ReactNode {
	switch (entry.type) {
		case "message": {
			const msg = entry.message;
			// omp-app: `custom` is omp's own message kind, which the wire's role list does not name.
			switch (msg.role as string) {
				case "user": {
					// omp-app: the files a message names (#2830) are drawn as chips under its text, not as the paragraph; what
					// was open in the app that embeds the panel is a tag over the message.
					const sent = (msg as Extract<typeof msg, { role: "user" }>).content;
					// omp-app: a message something other than the person put into the chat (a watcher, a scheduled
					// wake-up) is a notice under its source's name, never the person's message.
					const notice = splitAppNotice(typeof sent === "string" ? sent : contentText(sent));
					if (notice !== null)
						return (
							<Row kind="custom" gutter="" title={entry.timestamp}>
								<Note noticeId={entry.id} customType="app-notice" details={{ source: notice.source }} content={notice.text} />
							</Row>
						);
					const { content, files, context, mentions } = withoutAdded(sent);
					const images = typeof content === "string" ? [] : content.filter(block => block.type === "image");
					const text =
						typeof content === "string" ? content : content.filter(block => block.type !== "image");
					const hasText = typeof text === "string" ? text.trim() !== "" : text.length > 0;
					return (
						<Row
							kind="user"
							gutter="host"
							title={entry.timestamp}
							above={
								context === null && mentions === null ? undefined : (
									<SentContext context={context} mentions={mentions} />
								)
							}
							below={images.length > 0 ? <SentImages images={images} /> : undefined}
						>
							{hasText || files.length > 0 ? (
								<>
									<MsgContent content={text} />
									{files.length > 0 && host?.attachedFiles?.(files)}
								</>
							) : null}
						</Row>
					);
				}
				case "assistant":
					return (
						<Row kind="assistant" gutter="agent" title={entry.timestamp}>
							<AssistantBody
								message={msg as AssistantMessage}
								results={results}
								active={active}
								pending={false}
								host={host}
								entryId={entry.id}
							/>
						</Row>
					);
				case "custom": {
					const custom = msg as unknown as {
						customType: string;
						display?: boolean;
						details?: unknown;
						content: string | readonly (TextContent | ImageContent)[];
					};
					if (custom.display !== true) return null;
					return (
						<Row kind="custom" gutter="" title={entry.timestamp}>
							<CustomBody
								noticeId={entry.id}
								customType={custom.customType}
								details={custom.details}
								content={custom.content}
								cutEntry={noticeCut(entry.id, custom)}
							/>
						</Row>
					);
				}
				default:
					// toolResult entries are consumed via pairing; developer & unknown roles skipped
					return null;
			}
		}
		case "custom_message": {
			if (entry.customType === "collab-prompt") {
				const details = entry.details;
				const from =
					details !== null &&
					typeof details === "object" &&
					typeof (details as Record<string, unknown>).from === "string"
						? ((details as Record<string, unknown>).from as string)
						: "guest";
				return (
					<Row kind="user" gutter={<span className="tr-badge">{from}</span>} title={entry.timestamp}>
						<MsgContent content={entry.content} />
					</Row>
				);
			}
			if (!entry.display) return null;
			return (
				<Row kind="custom" gutter="" title={entry.timestamp}>
					<CustomBody
						noticeId={entry.id}
						customType={entry.customType}
						details={entry.details}
						content={entry.content}
						cutEntry={noticeCut(entry.id, entry)}
					/>
				</Row>
			);
		}
		case "compaction":
			return (
				<div className="tr-divider" title={entry.shortSummary ?? entry.summary}>
					<span>context compacted · {fmtTokens(entry.tokensBefore)} tokens</span>
				</div>
			);
		case "branch_summary":
			return (
				<div className="tr-divider" title={entry.summary}>
					<span>branch summary</span>
				</div>
			);
		case "model_change":
			return (
				<Row kind="marker" gutter="" title={entry.timestamp}>
					<span className="tr-marker">model → {entry.model}</span>
				</Row>
			);
		case "thinking_level_change":
			return (
				<Row kind="marker" gutter="" title={entry.timestamp}>
					<span className="tr-marker">thinking → {entry.thinkingLevel ?? "off"}</span>
				</Row>
			);
		default:
			// unknown entry types from newer hosts — skip tolerantly
			return null;
	}
}, entryRowEqual);

/**
 * Rows mounted at the tail. Large sessions carry thousands of entries; mounting
 * all of them makes every streamed token re-reconcile and re-lay-out the whole
 * transcript. Older rows mount a window at a time from the top.
 */
const WINDOW = 100;
/** Distance from the top (px) at which scrolling up mounts the previous window. */
const EARLIER_TRIGGER_PX = 200;

export function Transcript(props: TranscriptProps): ReactNode {
	const { entries, stream, streamDone, activeTools, working, compact, host, phase } = props;

	// null follows the tail. A number pins the first mounted entry while the
	// reader is scrolled away from the bottom, so appended entries never
	// unmount rows above the reader and shift the page under them.
	const [pinnedStart, setPinnedStart] = useState<number | null>(null);
	const tailStart = Math.max(0, entries.length - WINDOW);
	const start = pinnedStart === null ? tailStart : Math.min(pinnedStart, tailStart);
	const visible = useMemo(() => entries.slice(start), [entries, start]);

	// A tool result always follows its call, so visible rows only pair with visible results.
	const results = useMemo(() => {
		const map = new Map<string, ToolResultMessage>();
		for (const entry of visible) {
			if (entry.type === "message" && entry.message.role === "toolResult") {
				map.set(entry.message.toolCallId, entry.message);
			}
		}
		return map;
	}, [visible]);

	const rootRef = useRef<HTMLDivElement | null>(null);
	const lockRef = useRef(true);
	/**
	 * First visible row and its offset from the viewport top, captured before
	 * mounting earlier rows. Restoring against the row, not the total height
	 * delta, stays exact when the same commit also appends live entries.
	 */
	const prependRef = useRef<{ anchor: Element; offset: number } | null>(null);

	// Follow the tail while bottom-locked; releasing/re-arming happens in onScroll.
	useEffect(() => {
		const el = rootRef.current;
		if (el !== null) followTranscriptTail(el, lockRef);
	}, [entries, stream, activeTools, working]);

	// A `live` transition (initial connect or reconnect) jumps to the latest message
	// regardless of the prior scroll position. Absent for the agent drawer's compact transcript.
	useEffect(() => {
		const el = rootRef.current;
		if (phase !== "live" || el === null) return;
		setPinnedStart(null);
		followTranscriptTail(el, lockRef, true);
	}, [phase]);

	// Keep the reader's content in place when earlier rows mount above it.
	useLayoutEffect(() => {
		const el = rootRef.current;
		const before = prependRef.current;
		if (el === null || before === null) return;
		prependRef.current = null;
		if (!before.anchor.isConnected) return;
		el.scrollTop += before.anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - before.offset;
	}, [start]);

	const showEarlier = (): void => {
		const el = rootRef.current;
		if (el === null || start === 0 || prependRef.current !== null) return;
		const top = el.getBoundingClientRect().top;
		for (const row of el.children) {
			if (row.classList.contains("tr-earlier")) continue;
			const rect = row.getBoundingClientRect();
			if (rect.bottom <= top) continue;
			prependRef.current = { anchor: row, offset: rect.top - top };
			break;
		}
		setPinnedStart(Math.max(0, start - WINDOW));
	};

	// Tool calls committed anywhere in the session: rescanned when entries change,
	// not per streaming token or tool output update.
	const committedToolIds = useMemo(() => {
		const ids = new Set<string>();
		for (const entry of entries) {
			if (entry.type !== "message" || entry.message.role !== "assistant") continue;
			for (const block of entry.message.content) {
				if (block.type === "toolCall") ids.add(block.id);
			}
		}
		return ids;
	}, [entries]);

	// Active tools not already represented as toolCall blocks in committed rows or the stream ghost.
	const tailTools = useMemo(() => {
		const tail: ActiveTool[] = [];
		for (const tool of activeTools.values()) {
			if (committedToolIds.has(tool.toolCallId)) continue;
			if (stream?.content.some(block => block.type === "toolCall" && block.id === tool.toolCallId)) continue;
			tail.push(tool);
		}
		return tail;
	}, [committedToolIds, stream, activeTools]);

	// While the snapshot downloads the banner reports progress; an empty transcript isn't "no activity".
	const settled = phase === undefined || phase === "live";

	return (
		<div
			ref={rootRef}
			className={`tr-root${compact === true ? " tr-root--compact" : ""}`}
			onScroll={() => {
				const el = rootRef.current;
				if (el === null) return;
				updateTranscriptTailLock(el, lockRef);
				// Back at the bottom: drop the pin so the window trims to the tail again.
				if (lockRef.current) {
					if (pinnedStart !== null) setPinnedStart(null);
				} else if (pinnedStart === null) {
					setPinnedStart(start);
				}
				if (el.scrollTop <= EARLIER_TRIGGER_PX) showEarlier();
			}}
		>
			{settled && entries.length === 0 && stream === null && !working && (
				<div className="tr-empty">no activity yet</div>
			)}
			{start > 0 && (
				<button type="button" className="tr-earlier" onClick={showEarlier}>
					show {start.toLocaleString("en-US")} earlier
				</button>
			)}
			{visible.map(entry => (
				<EntryRow key={entry.id} entry={entry} results={results} active={activeTools} host={host} />
			))}
			{stream !== null && (
				<Row kind="assistant" gutter="agent">
					<AssistantBody
						message={stream}
						results={results}
						active={activeTools}
						pending={!streamDone}
						host={host}
					/>
				</Row>
			)}
			{tailTools.length > 0 && (
				<Row kind="assistant" gutter={stream === null ? "agent" : ""}>
					{tailTools.map(tool => (
						<ToolCard
							key={tool.toolCallId}
							toolCallId={tool.toolCallId}
							name={tool.toolName}
							intent={tool.intent}
							args={tool.args}
							running
							partialResult={tool.partialResult}
							host={host}
						/>
					))}
				</Row>
			)}
			{working && stream === null && activeTools.size === 0 && (
				<Row kind="assistant" gutter="agent">
					<div className="tr-shimmer">thinking…</div>
				</Row>
			)}
		</div>
	);
}
