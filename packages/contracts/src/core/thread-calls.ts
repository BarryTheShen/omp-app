/**
 * The row of a call an agent makes to one of Workbench's tools, in every app: the thread it is for, by its name, then
 * what it says or does there ("The backup · Copied; the check runs now"). Its arguments as they are begin with the
 * thread's id, which says nothing to the person.
 */

import { WORK_THREAD_TOOLS, type WorkThreadTool } from "../chat-host/work-threads";
import { shortName } from "./chat-mentions";
import { plainLine } from "./plain-line";
import { type ThreadNames, withoutOpenThreadId, withThreadNames } from "./thread-names";

/** What a call's row says. `thread`: null for a call about no thread of its own; its id where no name is known. */
export interface ThreadCallWords {
  readonly thread: string | null;
  readonly says: string;
}

type Args = Readonly<Record<string, unknown>>;

/** More of a call's words than this fits no row. */
const SAYS_MAX = 120;

/** Whether a tool is one of Workbench's. */
export const isThreadTool = (tool: string): tool is WorkThreadTool =>
  (WORK_THREAD_TOOLS as readonly string[]).includes(tool);

const isArgs = (value: unknown): value is Args =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

const listOf = (value: unknown): readonly Args[] =>
  Array.isArray(value) ? value.filter(isArgs) : [];

/** What an update changes when it has no words: the steps done, the name or the kind it gives, when it will be ready. */
function changes({ progress, title, kind, eta, tags }: Args, thread: string): string {
  if (isArgs(progress) && Number.isInteger(progress.done) && Number.isInteger(progress.total))
    return `${progress.done} of ${progress.total} steps completed`;
  // The row begins with the thread's name as it is now, most often this one.
  if (textOf(title) !== "") return title === thread ? "renamed" : `renamed to ${textOf(title)}`;
  if (textOf(eta) !== "") return eta === "none" ? "expected time removed" : `ready: ${textOf(eta)}`;
  if (textOf(kind) !== "") return `kind: ${textOf(kind)}`;
  return Array.isArray(tags) ? `tags: ${tags.join(", ")}` : "";
}

/** What a call says or does in its thread, in Markdown. */
function saysOf(tool: WorkThreadTool, args: Args, nameOf: (id: string) => string): string {
  const text = textOf(args.text);
  switch (tool) {
    case "thread_open":
      return text;
    case "thread_read":
      return textOf(args.id) === "" ? `${textOf(args.state) || "all"} threads` : "";
    case "thread_update":
      return text || changes(args, nameOf(textOf(args.id)));
    case "thread_ask": {
      const [first, ...more] = listOf(args.questions);
      const rest = more.length === 0 ? "" : ` (and ${more.length} more)`;
      return `${textOf(first?.question)}${rest}`;
    }
    case "thread_state":
      return args.state === "open" ? "reopened" : textOf(args.state);
    case "thread_link": {
      const thread = textOf(args.thread);
      if (thread !== "") return nameOf(thread);
      const { title, version, url, sha, chat } = args;
      return [title, version, url, sha, chat].map(textOf).find((each) => each !== "") ?? "";
    }
    case "thread_resolve":
      return args.withdraw === true ? `withdrawn: ${text}` : text;
    case "thread_split":
      return listOf(args.pieces)
        .map(({ title }) => textOf(title))
        .join(", ");
  }
}

/** The row's words for a call of `tool`, which may still be arriving; null when it is none of Workbench's tools. */
export function threadCallWords(
  tool: string,
  args: unknown,
  names: ThreadNames | null,
): ThreadCallWords | null {
  if (!isThreadTool(tool)) return null;
  const given = isArgs(args) ? args : {};
  const nameOf = (id: string): string => {
    const name = names?.get(id);
    if (name !== undefined) return name ?? id;
    // The start of an id, still arriving: it would stand there for a moment, and then turn into the name.
    for (const known of names?.keys() ?? []) if (known.startsWith(id)) return "";
    return id;
  };
  const plain = (markdown: string): string => {
    // A chat read later has a long text cut (`light-entries.ts`), and the cut may go through an id.
    const whole = markdown.length < SAYS_MAX ? markdown : withoutOpenThreadId(markdown, names);
    return withThreadNames(plainLine(whole), names);
  };
  const id = textOf(given.id);
  const thread = tool === "thread_open" ? plain(textOf(given.title)) : nameOf(id);
  return {
    thread: thread === "" ? null : shortName(thread),
    says: shortName(plain(saysOf(tool, given, nameOf)), SAYS_MAX),
  };
}
