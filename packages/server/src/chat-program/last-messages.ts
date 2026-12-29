/**
 * The last messages of a chat, word for word, which follow a summary: one made in a quiet hour (`quiet-summary.ts`), which
 * leaves the newest 20,000 tokens as they were, and after a long job those hold its tool calls and nothing the person said;
 * or one made for another chat (`go-on.ts`).
 */
import { splitAppNotice, splitHostContext } from "@omp-app/contracts";
import { withAppNotice } from "@omp-app/contracts/app-notice";

/** The kind of the message that holds them. */
export const LAST_MESSAGES_TYPE = "last-messages";

/** How far it goes back: to so many messages with so many of the person's among them, and to so much text at most. */
export interface Reach {
  readonly messages: number;
  readonly ofThePerson: number;
  readonly chars: number;
}
export const REACH: Reach = { messages: 10, ofThePerson: 3, chars: 24_000 };
/** One longer than this keeps its beginning and its end. */
const ONE_CHARS = 6_000;

/** What of a chat's entry counts here. omp's own have it, and so have those of the app's files. */
export interface Entry {
  readonly id: string;
  readonly type: string;
  /** ISO 8601. */
  readonly timestamp: string;
  readonly message?: {
    readonly role: string;
    readonly content?: unknown;
    readonly synthetic?: boolean;
    readonly attribution?: string;
  };
  readonly customType?: string;
  readonly details?: unknown;
}

export interface LastMessage {
  /** The person in the chat, the person in one of its Workbench threads, or the chat. */
  readonly by: "user" | "thread" | "chat";
  /** Epoch ms. */
  readonly at: number;
  readonly text: string;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part: { readonly type?: unknown; readonly text?: unknown }) =>
      part.type === "text" && typeof part.text === "string" ? [part.text] : [],
    )
    .join("\n");
}

/** What the person said with a message, and where; null: it is a program's, another chat's or omp's own. */
function personsWords(content: unknown): Pick<LastMessage, "by" | "text"> | null {
  const text = textOf(content).trim();
  const notice = splitAppNotice(text);
  if (notice !== null)
    return notice.source === "thread" ? { by: "thread", text: notice.text } : null;
  const typed = splitHostContext(text).text.trim();
  return typed === "" ? null : { by: "user", text: typed };
}

const callsTools = (content: unknown): boolean =>
  Array.isArray(content) &&
  content.some((part: { readonly type?: unknown }) => part.type === "toolCall");

/** What a harness or a plugin says in the person's place is none of their words. */
const isPersons = ({ synthetic, attribution }: NonNullable<Entry["message"]>): boolean =>
  synthetic !== true && attribution !== "agent";

interface Said {
  readonly index: number;
  readonly message: LastMessage;
}

/**
 * What was said in a chat, the newest first, each with the place of its entry: what the person wrote, the chat's first
 * words after it, and what it said as it was done. Its words between two steps are left out. Read from the end, as a long
 * chat's older entries lie on disk.
 */
function* saidBefore(entries: readonly Entry[]): Generator<Said> {
  /** The chat's words at a step, which are its answer if the person's message comes right before them. */
  let answer: Said | null = null;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index] as Entry;
    if (entry.type === "custom_message" && entry.customType === LAST_MESSAGES_TYPE) {
      // Those before an earlier summary: what is older than they are is theirs to say.
      const { messages } = entry.details as { readonly messages: readonly LastMessage[] };
      yield* messages.toReversed().map((message) => ({ index, message }));
      return;
    }
    const { message } = entry;
    if (entry.type !== "message" || message === undefined) continue;
    const at = Date.parse(entry.timestamp);
    if (message.role === "assistant") {
      const text = textOf(message.content).trim();
      if (text === "") continue;
      const words: Said = { index, message: { by: "chat", at, text } };
      if (callsTools(message.content)) {
        answer = words;
      } else {
        answer = null;
        yield words;
      }
    } else if (message.role === "user" && isPersons(message)) {
      const said = personsWords(message.content);
      if (said !== null) {
        if (answer !== null) yield answer;
        yield { index, message: { ...said, at } };
      }
      answer = null;
    }
  }
}

function cut(text: string): string {
  if (text.length <= ONE_CHARS) return text;
  const end = Math.floor(ONE_CHARS / 3);
  const left = (text.length - ONE_CHARS).toLocaleString("en-US");
  return `${text.slice(0, ONE_CHARS - end)}\n[… ${left} characters left out …]\n${text.slice(-end)}`;
}

/**
 * The chat's last messages that no longer stand in it as they were, the oldest first; `keptFrom`: the first entry that does,
 * null: none does.
 */
export function lastMessages(
  entries: readonly Entry[],
  keptFrom: string | null,
  reach = REACH,
): LastMessage[] {
  const from = entries.findLastIndex(({ id }) => id === keptFrom);
  const kept = from === -1 ? entries.length : from;
  const last: LastMessage[] = [];
  let messages = 0;
  let persons = 0;
  let chars = 0;
  for (const { index, message } of saidBefore(entries)) {
    if (messages >= reach.messages && persons >= reach.ofThePerson) break;
    messages += 1;
    if (message.by !== "chat") persons += 1;
    if (index >= kept) continue;
    const text = cut(message.text);
    if (chars + text.length > reach.chars) break;
    chars += text.length;
    last.push({ ...message, text });
  }
  return last.reverse();
}

const minuteOf = (at: number): string =>
  `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** Messages as an agent reads them; `chat`: what it is to call the one that wrote the chat's. */
export function inWords(messages: readonly LastMessage[], chat: string): string {
  const who = { user: "The user", thread: "The user, in a Workbench thread", chat };
  const indented = (text: string): string => text.replaceAll(/^(?=.)/gm, "  ");
  return messages
    .map(({ by, at, text }) => `${who[by]}, ${minuteOf(at)}:\n\n${indented(text)}`)
    .join("\n\n");
}

/** Those messages as the chat reads them after its summary. */
export const lastMessagesText = (messages: readonly LastMessage[]): string =>
  `This chat was summarised while it was quiet. These are its last messages before that, word for word, the oldest first; what came after them you still have as it was. Nobody waits for an answer to this.\n\n${inWords(messages, "You")}`;

/**
 * What a chat is told after its summary, for a message of its own that the person does not see: they have those words above
 * the summary already. Null where the summary left all of them as they were.
 */
export function lastMessagesAfter(entries: readonly Entry[], keptFrom: string) {
  const messages = lastMessages(entries, keptFrom);
  if (messages.length === 0) return null;
  return {
    customType: LAST_MESSAGES_TYPE,
    content: withAppNotice("summary", lastMessagesText(messages)),
    display: false,
    details: { messages },
  };
}
