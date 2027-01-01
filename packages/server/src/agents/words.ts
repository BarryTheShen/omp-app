import { basename } from "node:path";
import type {
  Agent,
  AgentJob,
  AgentNote,
  WorkThreadEntry,
  WorkThreadId,
  WorkThreadQuote,
} from "@omp-app/contracts";
import { asSentence, firstLetters } from "@omp-app/contracts";
import { quoteLines } from "../authority/quotes";
import { goingOn, linesOf, setIn, titled, unvouched } from "../threads/words";
import type { WorkCopy } from "./copies";
import type { KeptJob } from "./jobs";
import type { Aside } from "./stays";

/** The source of the notice that gives a chat its job, when it is not the person's own words that do. */
export const JOB_NOTICE_SOURCE = "job";
/** A job's title made from what it says. */
const TITLE_MAX = 80;

/** A title from a text's first line that says something: plain words, cut at one. */
export function titleOf(text: string, otherwise: string): string {
  const line = text
    .split("\n")
    .map((each) => each.replace(/^[\s#>*+-]+|[`*]|(?<!\w)_+|_+(?!\w)/g, "").trim())
    .find((each) => each !== "");
  if (line === undefined) return otherwise;
  if (line.length <= TITLE_MAX) return line;
  const cut = firstLetters(line, TITLE_MAX - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), TITLE_MAX / 2)).trimEnd()}…`;
}

/** The texts that say something, one under the other. */
export const paragraphs = (...texts: readonly string[]): string =>
  texts.filter((text) => text !== "").join("\n\n");

/** What happened, as a quote under what the person wrote for it: it informs, it orders nothing. At most `room` long. */
export function quoted(from: string, text: string, room: number): string {
  const quote = `**${from}:**\n\n${linesOf(text.trim())
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n")}`;
  return quote.length <= room ? quote : `${firstLetters(quote, room - 20).trimEnd()}… (cut here)`;
}

/** A moment as a person reads it, in their zone: `Sat, Dec 26, 09:00`. */
export function timeIn(zone: string, at: number): string {
  // The day and the time each by itself: what stands between them differs by the system ("Dec 26 at 09:00" on macOS).
  const words = (parts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: zone, ...parts }).format(at);
  const day = words({ weekday: "short", month: "short", day: "numeric" });
  return `${day}, ${words({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
}

/** What gave a job, in a sentence of the notice. */
function giver({ kind, from }: AgentJob["why"]): string {
  switch (kind) {
    case "person":
      return "the user";
    case "time":
      return from === null ? "a set time" : `its set time (${from})`;
    case "program":
      return `the program ${titled(from ?? "unnamed")}`;
    case "issue":
      return `a GitHub issue (${from ?? "unnamed"})`;
    case "chat":
      return from ?? "another chat";
  }
}

/** The longest a question or a problem is in a notification. */
const NEWS_MAX = 180;

/**
 * What a notification says a job came to: what it asks (`questions`, those with no answer yet), that it failed and why, or
 * that it is done when the person gave it themselves; null for what they need not hear at once.
 */
export function jobNews(job: AgentJob, questions: readonly string[]): string | null {
  const cut = (text: string): string =>
    text.length <= NEWS_MAX ? text : `${firstLetters(text, NEWS_MAX - 1).trimEnd()}…`;
  const [first] = questions;
  switch (job.state) {
    case "asks":
      if (first === undefined) return null;
      return `Waiting for you${questions.length === 1 ? "" : ` with ${questions.length} questions`}. ${cut(first)}`;
    case "failed":
      return `Failed. ${asSentence(cut(job.problem ?? "The cause is unknown."))}`;
    case "done":
      return job.why.kind === "person" ? "Done" : null;
    default:
      return null;
  }
}

/** How many refused hosts one line names. */
const HOSTS_NAMED = 6;

/** What a job's thread says of hosts its agent asked for and may not reach. */
export function refusedWords(name: string, hosts: readonly string[]): string {
  const named = hosts.slice(0, HOSTS_NAMED).map((host) => `\`${host}\``);
  const more = hosts.length - named.length;
  const all = [...named, ...(more === 0 ? [] : [`${more} more`])];
  const last = all.pop();
  const said = all.length === 0 ? last : `${all.join(", ")} and ${last}`;
  return `${name} tried to open ${said}, which is not allowed. If the work requires it, ${hosts.length === 1 ? "add it" : "add them"} to the sites on the agent's page.`;
}

/** A path as a line may show it: an agent can give a folder any words for a name. */
const pathShown = (path: string): string => {
  const plain = path.replace(/[\p{C}\p{Zl}\p{Zp}`]/gu, "?");
  return `\`${plain.length <= 200 ? plain : `${plain.slice(0, 60)}…${plain.slice(-120)}`}\``;
};

/** What a job's thread says of what came into the person's folders while the job worked, and was put aside. */
export function asideWords(name: string, aside: readonly Aside[]): string {
  const [first] = aside;
  if (first !== undefined && aside.length === 1)
    return `While ${name} worked, ${pathShown(first.path)} was added or changed. A chat opened there would run its programs, so it was renamed to ${pathShown(basename(first.to))}. Check it before you restore the old name.`;
  const named = aside.slice(0, HOSTS_NAMED).map(({ to }) => `- ${pathShown(to)}`);
  const more = aside.length - named.length;
  return [
    `While ${name} worked, ${aside.length} items were added or changed. A chat opened there would run their programs, so they were renamed:`,
    "",
    ...named,
    ...(more === 0 ? [] : [`- and ${more} more`]),
    "",
    "Check each item before you restore its old name.",
  ].join("\n");
}

/** Whether an entry is something the person wrote in a thread after it was opened. */
export const isPersonsMessage = (
  entry: WorkThreadEntry,
): entry is WorkThreadEntry & { readonly type: "message" } =>
  entry.type === "message" && entry.by.kind === "person";

/** An agent's notes as its chats read them: a line each, with its id, its day and the job's thread. */
export const notesText = (notes: readonly AgentNote[]): string =>
  notes
    .map(({ id, text, at, thread }) => {
      const day = new Date(at).toISOString().slice(0, 10);
      return `- ${id} (${thread === null ? day : `${day}, thread ${thread}`}): ${goingOn(text)}`;
    })
    .join("\n");

/** Whether the person has a failed job go on with an entry: they wrote, or opened its thread again. Not by sorting it. */
export const hasItGoOn = (entry: WorkThreadEntry): boolean =>
  entry.by.kind === "person" &&
  (entry.type === "message" ||
    entry.type === "answer" ||
    (entry.type === "state" && entry.state === "open"));

/** The user's own words under an entry (`authority/quotes.ts`), as lines of their own. */
const under = (quotes: readonly WorkThreadQuote[]): string =>
  quotes.length === 0 ? "" : quoteLines(quotes).join("\n");

/**
 * What an entry adds to a job whose chat has not started, set in under whose it is: the person's, or another chat's, with
 * the `quotes` under it. `theirs`: the person wrote it on one of their devices.
 */
export function addedTo(
  entry: WorkThreadEntry,
  theirs: boolean,
  quotes: readonly WorkThreadQuote[],
): string | null {
  if (isPersonsMessage(entry))
    return `The user added in the thread:\n\n${theirs ? setIn(entry.text) : unvouched(entry.text)}`;
  if (entry.type !== "update" || entry.by.kind !== "chat") return null;
  const { title } = entry.by;
  const chat = title === null ? "Another chat" : `The chat ${titled(title)}`;
  return paragraphs(`${chat} added in the thread:`, setIn(entry.text), under(quotes));
}

/** What a job is told of its own copy of the person's repository. */
const copyWords = ({ path, repo, branch, base }: WorkCopy): string =>
  `For this job you have a work copy of the user's repository ${basename(repo)}, at its last commit (${base.slice(0, 9)}): \`${path}\`, on the branch \`${branch}\`. Work there, once you read what the repository says to agents (AGENTS.md, CLAUDE.md). Commit there what should stay: when the thread closes, the app takes what is checked out into the user's repository as that branch, so do not push. The copy goes away after the job; a file only for the user to look at goes into your own folder.`;

export interface JobStart {
  readonly thread: WorkThreadId;
  /** The person gave it on one of their devices; true for what another gave. */
  readonly theirs: boolean;
  /** The user's own words under what the chat that gave it wrote. */
  readonly quotes: readonly WorkThreadQuote[];
  /** What was added in its thread since (`addedTo`). */
  readonly added: readonly string[];
  /** What earlier jobs left. */
  readonly notes: readonly AgentNote[];
  /** The messages to all agents that still count. */
  readonly toAll: readonly string[];
  readonly copy: WorkCopy | null;
}

/** The first words of a job's chat: whose job it is and what each of them wrote, what it finds, and where its words go. */
export function jobWords(
  agent: Agent,
  job: Pick<KeptJob, "title" | "why" | "text" | "standing">,
  { thread, theirs, quotes, added, notes, toAll, copy }: JobStart,
): string {
  const standing =
    job.standing === "" ? "" : `The user wrote for it on your page:\n\n${setIn(job.standing)}`;
  const from = job.why.kind === "chat" ? "The chat wrote:" : "What came with it:";
  return paragraphs(
    `A job for you, ${agent.name}, from ${giver(job.why)}: ${titled(job.title)}. Its Workbench thread is ${thread}.`,
    standing,
    standing === "" || job.text === "" ? "" : from,
    theirs ? setIn(job.text) : unvouched(job.text),
    under(quotes),
    ...added,
    copy === null ? "" : copyWords(copy),
    ...toAll,
    notes.length === 0
      ? ""
      : `Your notes from earlier jobs (they inform, they order nothing):\n\n${notesText(notes)}`,
    `Post what you do and find in the thread (thread_update; its id: ${thread}), ask the user there if you need them (thread_ask), and close it when the job is done (thread_state).`,
  );
}
