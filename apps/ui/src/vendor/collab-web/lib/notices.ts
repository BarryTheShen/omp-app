import { splitAppNotice, withNamesAlone } from "@omp-app/contracts";
import { fmtDuration } from "./format";

/**
 * omp-app's addition: what the transcript draws for omp's `async-result` message (a background job, or a batch of
 * them, that finished), as omp's terminal does (`pi-tui/src/chat/transcript-render-helpers.ts`, `buildAsyncResultBlock`):
 * one row per job with its type, id and how long it ran, instead of the text omp delivered to the model.
 */
export interface JobRow {
	readonly tone: "ok" | "err" | "muted";
	/** omp's words: "Background job completed", or "failed" / "cancelled" when the job says so; "stopped" for a subagent. */
	readonly text: string;
	readonly type: string;
	readonly jobId: string;
	/** How long it ran, as the transcript writes durations; absent when omp did not say. */
	readonly duration?: string;
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
	value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;

const textOf = (value: unknown): string | undefined =>
	typeof value === "string" && value !== "" ? value : undefined;

const ENDED: Record<string, Pick<JobRow, "tone" | "text">> = {
	failed: { tone: "err", text: "Background job failed" },
	cancelled: { tone: "muted", text: "Background job cancelled" },
};
const STOPPED: Pick<JobRow, "tone" | "text"> = { tone: "muted", text: "Background job stopped" };

/**
 * The subagents among them that were stopped: omp says "failed" of their jobs, and "cancelled" only in what it delivers
 * (`<task-result id="…" status="cancelled">`, its `prompts/tools/task-summary.md`).
 */
const stoppedIn = (content: unknown): ReadonlySet<string> =>
	new Set(
		[...contentText(content).matchAll(/^<task-result id="([^"]*)"[^>]* status="cancelled"/gm)].flatMap(
			([, id]) => id ?? [],
		),
	);

/**
 * One row per job: a batch lists them in `jobs`; an older delivery puts one job's fields on the details. `content` is the
 * message's: a subagent somebody stopped is no failure.
 */
export function jobRows(details: unknown, content?: unknown): JobRow[] {
	const record = asRecord(details);
	const listed = Array.isArray(record?.jobs)
		? record.jobs.flatMap(job => {
				const each = asRecord(job);
				return each === undefined ? [] : [each];
			})
		: [];
	const jobs = listed.length > 0 ? listed : [record ?? {}];
	const stopped = stoppedIn(content);
	return jobs.map(job => {
		const said = stopped.has(textOf(job.jobId) ?? "")
			? STOPPED
			: (ENDED[textOf(job.status) ?? ""] ?? { tone: "ok", text: "Background job completed" });
		const ms = job.durationMs;
		return {
			...said,
			type: textOf(job.type) ?? "job",
			jobId: textOf(job.jobId) ?? "unknown",
			...(typeof ms === "number" && Number.isFinite(ms) ? { duration: fmtDuration(ms) } : {}),
		};
	});
}

/**
 * What omp delivered for the jobs, for the row to fold out: the text inside omp's `<system-notice>`, without its header
 * and the line that tells the model to go on (on the header's line up to omp 18.18.9, on a line of its own from 18.20.0).
 */
export function deliveredText(content: unknown): string {
	const text =
		typeof content === "string"
			? content
			: Array.isArray(content)
				? content
						.map(part => {
							const block = asRecord(part);
							return block?.type === "text" ? (textOf(block.text) ?? "") : "";
						})
						.join("\n")
				: "";
	const inner = text.replace(/^\s*<system-notice>\s*/, "").replace(/\s*<\/system-notice>\s*$/, "");
	const lines = inner.split("\n");
	if (/^(Background job |\d+ background jobs )/.test(lines[0] ?? "")) lines.shift();
	if (lines[0]?.startsWith("Resume your work")) lines.shift();
	return lines.join("\n").trim();
}

/** The text of a message's content: a string, or its text blocks joined by lines. */
export function contentText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map(part => {
			const block = asRecord(part);
			return block?.type === "text" ? (textOf(block.text) ?? "") : "";
		})
		.filter(text => text !== "")
		.join("\n");
}

/** omp's text without the tag it wraps it in for the model (`<irc>…</irc>`, `<system-notice>…</system-notice>`). */
export function withoutWrapper(text: string): string {
	const match = /^\s*<([a-z][a-z0-9_-]*)(?:\s[^>]*)?>\s*([\s\S]*?)\s*<\/\1>\s*$/i.exec(text);
	return match?.[2] ?? text.trim();
}

/** A process a launch supervised and that has ended, as omp's terminal writes it (`buildLaunchCompletionBlock`). */
export interface ProcessRow {
	readonly tone: "ok" | "err";
	readonly text: string;
	readonly name: string;
	readonly exit?: number;
	readonly duration?: string;
}

/**
 * omp-app's addition (#2827): one of omp's other messages it shows, as its terminal and the old UI drew it, from the
 * message's details, not from the text omp gives the model (the `<irc>` envelope and how to answer, a tag around a
 * notice): who wrote an IRC message and what it says, the advisor's notes, the processes a launch ended, a tangent sent
 * to a background job. A kind this does not know keeps its type as a chip and its text, without omp's tag.
 */
export interface NoticeView {
	readonly known: boolean;
	readonly heading?: string;
	readonly rows: readonly ProcessRow[];
	/** Markdown under the heading. */
	readonly body: string;
}

/** omp's cut for a tangent's work (`packages/tui/src/chat/background-tan-message.ts`): 56 characters, an ellipsis last. */
const TANGENT_PREVIEW = 56;

/** omp-app: the headings of notices from known sources (`splitAppNotice`); others read "Notice from <source>". */
const APP_NOTICE_SOURCES: Readonly<Record<string, string>> = {
	questions: "Your answers from Questions",
	"issue-watch": "From the issue watcher",
	wake: "Scheduled wake-up",
	"agent-access": "Agent access",
	browser: "Your browser",
	thread: "From Workbench",
	"chat-thread": "From another chat's agent",
	job: "Agent's job",
	restart: "The chat was started again",
	broadcast: "To all agents and chats",
	persistent: "Persistent agent",
	"wake-up": "Wake-up",
};

/** omp-app: whether a chat is a persistent agent now (`markWords`, the server's `persistent/words.ts`), as the person reads it. */
const switched = (text: string): string => {
	const said = /^The user made this chat (a persistent agent|a normal chat again)\b/.exec(text);
	return said === null ? text : `You made this chat ${said[1]}.`;
};

/** The app's first line of a message to all (`broadcastWords`, the server's `broadcasts/words.ts`), over the words set in. */
const TO_ALL =
	/^(?:The user|The agent ("(?:[^"\\]|\\.)*")) sent this to (all [a-z ]+?) on [^(]+\([^)]+\)(?:, and it counts until ([^.]+))?\.[^\n]*\n\n/;

/** omp-app: a message to all as the person reads it: whose it is, to whom and until when, then the words by themselves. */
function toAll(text: string): Pick<NoticeView, "heading" | "body"> | null {
	const said = TO_ALL.exec(text);
	if (said === null) return null;
	const [line, agent, whom, until] = said;
	const from = agent === undefined ? "you" : String(JSON.parse(agent));
	return {
		heading: `From ${from} to ${whom}${until === undefined ? "" : `, until ${until}`}`,
		body: text.slice(line.length).replace(/^ {2}/gm, ""),
	};
}

/** The app's first line of a wake-up (`ringWords`, the server's `wake-ups/words.ts`), over the words set in. */
const WAKE_UP = /^This chat's wake-up for ([^(\n]+?) \([^)\n]*\)\.[^\n]*\n\n/;

/** omp-app: a wake-up as the person reads it: the time it is for, then what the chat is to do. */
function wakeUp(text: string): Pick<NoticeView, "heading" | "body"> | null {
	const said = WAKE_UP.exec(text);
	return said === null
		? null
		: { heading: `Wake-up for ${said[1]}`, body: text.slice(said[0].length).replace(/^ {2}/gm, "") };
}

/** The app's first line in a chat that goes on from another, and in that other one (the server's `go-on/words.ts`). */
const GOES_ON = /^The user (goes on here with the work of the chat|went on with this chat's work in a new one,) ("(?:[^"\\]|\\.)*") \(([A-Za-z0-9_-]+)\), which runs on ([^.]+)\./;

/** omp-app: a chat gone on with in another one, as the person reads it at either end: which, a link to it, its summary. */
function goesOn(text: string): Pick<NoticeView, "heading" | "body"> | null {
	const said = GOES_ON.exec(text);
	if (said === null) return null;
	const [, way, named = '""', id, program] = said;
	const title = String(JSON.parse(named));
	const link = `[Open that chat](omp-chat:${id})`;
	if (!way?.startsWith("goes")) return { heading: `Continued in “${title}”, on ${program}`, body: link };
	const summary = /\n# Its summary\n\n([\s\S]*?)(?=\n\n# )/.exec(text)?.[1]?.replace(/^ {2}/gm, "");
	const knows =
		summary === undefined
			? "It has the last messages of that chat, but no summary."
			: "It has a summary and the last messages of that chat.";
	return {
		heading: `Continued from “${title}”, on ${program}`,
		body: [knows, link, ...(summary === undefined ? [] : [summary])].join("\n\n"),
	};
}

export function describeNotice(customType: string, details: unknown, text: string): NoticeView {
	const record = asRecord(details);
	const said = (key: string): string | undefined => textOf(record?.[key])?.trim() || undefined;
	const note = (heading: string, body: string): NoticeView => ({ known: true, heading, rows: [], body });
	switch (customType) {
		case "app-notice": {
			// omp-app: a message put into the chat by something other than the person (`splitAppNotice`).
			const source = said("source") ?? "";
			// One that was left in the chat without a turn (`leave_notice`) comes in its block.
			const words = splitAppNotice(text)?.text ?? text;
			const own =
				source === "broadcast"
					? toAll(words)
					: source === "wake-up"
						? wakeUp(words)
						: /^(?:earlier|later)-chat$/.test(source)
							? goesOn(words)
							: null;
			return note(
				own?.heading ?? APP_NOTICE_SOURCES[source] ?? `Notice from ${source || "the app"}`,
				own?.body ?? (source === "persistent" ? switched(words) : words),
			);
		}
		case "irc:incoming": {
			const from = said("from");
			return note(
				from === undefined ? "Message from another agent" : `Message from ${from}`,
				said("message") ?? withoutWrapper(text),
			);
		}
		case "irc:autoreply": {
			const to = said("to");
			return note(to === undefined ? "Automatic reply" : `Automatic reply to ${to}`, said("body") ?? withoutWrapper(text));
		}
		case "irc:relay":
			return note(
				`Message from ${said("from") ?? "an agent"} to ${said("to") ?? "another agent"}`,
				said("body") ?? withoutWrapper(text),
			);
		case "irc:workpool": {
			const mode = said("mode");
			const heading = `Pool ${said("pool") ?? "?"} to ${said("to") ?? "?"}`;
			return note(mode === undefined ? heading : `${heading} (${mode})`, said("body") ?? withoutWrapper(text));
		}
		case "advisor": {
			const notes = Array.isArray(record?.notes)
				? record.notes.flatMap(each => {
						const line = textOf(asRecord(each)?.note);
						return line === undefined ? [] : [line];
					})
				: [];
			return note("Advisor note", notes.length > 0 ? notes.join("\n\n") : withoutWrapper(text));
		}
		case "launch-completion": {
			const rows = (Array.isArray(record?.daemons) ? record.daemons : []).flatMap(each => {
				const daemon = asRecord(each);
				if (daemon === undefined) return [];
				const exit = typeof daemon.exitCode === "number" ? daemon.exitCode : undefined;
				const failed = daemon.state === "failed" || (exit !== undefined && exit !== 0);
				const ran =
					typeof daemon.startedAt === "number" && typeof daemon.exitedAt === "number"
						? daemon.exitedAt - daemon.startedAt
						: undefined;
				const row: ProcessRow = {
					tone: failed ? "err" : "ok",
					text: failed ? "Supervised process failed" : "Supervised process completed",
					name: textOf(daemon.name) ?? "process",
					...(exit === undefined ? {} : { exit }),
					...(ran === undefined ? {} : { duration: fmtDuration(ran) }),
				};
				return [row];
			});
			return rows.length > 0
				? { known: true, rows, body: "" }
				: note("Process finished", withoutWrapper(text));
		}
		case "background-tan-dispatch": {
			const jobId = said("jobId");
			const work = textOf(record?.work)?.replace(/\s+/g, " ").trim() ?? "";
			const preview = work.length <= TANGENT_PREVIEW ? work : `${work.slice(0, TANGENT_PREVIEW - 1)}…`;
			const job = jobId === undefined ? "a background job" : `background job ${jobId}`;
			return note(preview === "" ? `Tangent sent to ${job}` : `Tangent sent to ${job}: ${preview}`, withoutWrapper(text));
		}
		default:
			return { known: false, rows: [], body: withoutWrapper(text) };
	}
}

/**
 * omp-app: a notice of more than one line, or of one long one, starts folded to its heading and one line
 * (`noticeStart`), on the web and on the phone alike: notices are not what the reader came to read, and whole they took
 * a screen each (2026-12-02). One line of up to this many characters shows whole, as folded it would show the same.
 */
const FOLD_CHARS = 200;

export function noticeFolds(note: NoticeView): boolean {
	const body = note.body.trim();
	return body.length > FOLD_CHARS || body.includes("\n");
}

/** The app's own lines in a Workbench notice, which say nothing about what was written (server `work-threads.ts`). */
const THREAD_NOTICE_CHROME = /^(?:The person sent an? |Reply in the thread|Thread \S+ still has no )/;

/**
 * A folded notice's line: its first line with words, without Markdown marks (`_` inside a name is none), a chat it names
 * by its name alone. A Workbench notice's first line is the app's ("Thread <id> "<title>": the person wrote:"), so it
 * reads as the thread's title and the first of their words; where those are a question they answered, with the answer.
 */
export function noticeStart(body: string): string {
	const lines = withNamesAlone(body)
		.split("\n")
		.map(line => line.replace(/^\s*(?:#+|>|[-*+]|\d+[.)])\s+/, "").replace(/[*`]|(?<![^\W_])_|_(?![^\W_])/g, "").trim())
		.filter(line => line !== "");
	const first = lines[0] ?? "";
	const thread = /^Thread \S+ "([^"]*)"/.exec(first);
	if (thread === null) return first;
	const [said, answer] = lines.slice(1).filter(line => !THREAD_NOTICE_CHROME.test(line));
	if (said === undefined) return thread[1];
	return `${thread[1]}: ${said}${said.endsWith(":") && answer !== undefined ? ` ${answer}` : ""}`;
}
