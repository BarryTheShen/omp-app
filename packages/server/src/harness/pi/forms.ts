/**
 * pi's tools by the names and arguments the app's cards read, as they are told and stand in the chat's file, and back: a
 * model that goes on is to find its calls as it made them.
 */
import { type ChatMessage, INTENT_FIELD, type ToolCallContent } from "@omp-app/contracts/chat";
import { rowOf, type Task } from "./jobs";

type Args = Readonly<Record<string, unknown>>;

/** What a changed call or result keeps of pi's. */
interface AsMade {
  readonly name: string;
  readonly arguments?: Args;
}

interface Shown {
  readonly name: string;
  readonly args: Args;
}

/** What a call names by a number alone, and a card in words. */
export interface Known {
  /** A task of the chat's to-do list. */
  readonly task?: (id: number) => string | undefined;
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const FORMS: Readonly<Record<string, (args: Args, known: Known) => Shown>> = {
  // The app's file finder has its folder and its pattern in one.
  find: ({ pattern, path, ...rest }) => ({
    name: "glob",
    args: {
      ...rest,
      path: [path, pattern].filter((part) => typeof part === "string" && part !== "").join("/"),
    },
  }),
  // The app's `read` lists a folder.
  ls: ({ path, ...rest }) => ({ name: "read", args: { ...rest, path: path ?? "." } }),
  grep: ({ ignoreCase, ...rest }) => ({
    name: "grep",
    args: ignoreCase === true ? { ...rest, i: true } : rest,
  }),
  web_search: ({ query, queries, recencyFilter, numResults, ...rest }) => ({
    name: "web_search",
    args: {
      ...rest,
      query: text(query) ?? list(queries).join(" · "),
      ...(recencyFilter === undefined ? {} : { recency: recencyFilter }),
      ...(numResults === undefined ? {} : { limit: numResults }),
    },
  }),
  fetch_content: ({ url, urls, ...rest }) => ({
    name: "fetch",
    args: { ...rest, url: text(url) ?? list(urls).join(", ") },
  }),
  // What a search or a page left, read on from.
  get_search_content: ({ url, query, offset: _characters, limit: _more, ...rest }) => ({
    name: "read",
    args: { ...rest, path: text(url) ?? text(query) ?? "what was found on the web" },
  }),
  // A command in the background, with the words the agent has for it.
  bg_run: ({ command, name, timeoutSeconds }) => ({
    name: "bash",
    args: {
      command,
      ...(timeoutSeconds === undefined ? {} : { timeout: timeoutSeconds }),
      [INTENT_FIELD]: name,
    },
  }),
  bg_status: ({ taskId }) => ({
    name: "job",
    args: text(taskId) === undefined ? { list: true } : { poll: [taskId] },
  }),
  bg_logs: ({ taskId }) => ({ name: "job", args: { poll: [taskId] } }),
  bg_kill: ({ taskId }) => ({ name: "job", args: { cancel: [taskId] } }),
  todo: (args, { task }) => {
    const { action, subject, tasks, id, status } = args;
    const added = list(tasks).map((each) => (each as { readonly subject?: unknown }).subject);
    const about = text(subject) ?? text(added[0]) ?? task?.(Number(id));
    return {
      name: "todo",
      args: {
        op: TO_DO[String(action === "update" ? (status ?? action) : action)] ?? action,
        ...(about === undefined ? {} : { task: about }),
        ...(added.length > 1 ? { items: added } : {}),
      },
    };
  },
  subagent: ({ agent, task, tasks, action }) => {
    if (task === undefined && tasks === undefined)
      return { name: "task", args: { agent, description: action } };
    const items = list(tasks ?? [{ task }]).map((each) =>
      ofHelper((each as { readonly task?: unknown }).task),
    );
    return {
      name: "task",
      args: {
        agent: agent ?? (list(tasks)[0] as { readonly agent?: unknown } | undefined)?.agent,
        ...(tasks === undefined ? items[0] : { tasks: items }),
      },
    };
  },
};

/** What is done to the to-do list, in omp's words for it; any other goes by its own. */
const TO_DO: Readonly<Record<string, string>> = {
  create: "add",
  in_progress: "start",
  completed: "done",
  pending: "update",
  delete: "drop",
  deleted: "drop",
};

const LINE_CHARS = 80;
/** What a helper's task is called: its first line. */
export function firstLine(task: string): string {
  const line = task.trim().split("\n", 1)[0] ?? "";
  return line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS - 1)}…` : line;
}

/** A helper's task: its first line, and the whole of it where that is more. */
function ofHelper(task: unknown): Args {
  const whole = text(task)?.trim() ?? "";
  const line = firstLine(whole);
  return { description: line, ...(line === whole ? {} : { assignment: whole }) };
}

/** A call's name and arguments for the app. */
export function shownCall(
  name: string,
  args: unknown,
  known: Known = {},
): { readonly name: string; readonly args: unknown } {
  const form = FORMS[name];
  return form === undefined ? { name, args } : form((args ?? {}) as Args, known);
}

/** A reply or a tool's result for the app; the same one when nothing of it differs. */
export function shown<Message extends ChatMessage>(message: Message, known: Known = {}): Message {
  if (message.role === "toolResult") {
    const { name } = shownCall(message.toolName, {});
    if (name === message.toolName) return message;
    const harness: AsMade = { name: message.toolName };
    return { ...message, toolName: name, harness };
  }
  if (message.role !== "assistant") return message;
  if (!message.content.some((part) => part.type === "toolCall" && part.name in FORMS))
    return message;
  const content = message.content.map((part) => {
    if (part.type !== "toolCall" || !(part.name in FORMS)) return part;
    const { name, args } = shownCall(part.name, part.arguments, known);
    const harness: AsMade = { name: part.name, arguments: part.arguments };
    return { ...part, name, arguments: args as ToolCallContent["arguments"], harness };
  });
  return { ...message, content };
}

/** A message of the file as pi made it. */
export function asCalled(message: ChatMessage): ChatMessage {
  if (message.role === "toolResult") {
    const { harness, ...rest } = message as typeof message & { harness?: AsMade };
    return harness === undefined ? message : { ...rest, toolName: harness.name };
  }
  if (message.role !== "assistant") return message;
  if (!message.content.some((part) => part.type === "toolCall" && "harness" in part))
    return message;
  const content = message.content.map((part) => {
    if (part.type !== "toolCall") return part;
    const { harness, ...rest } = part as ToolCallContent & { harness?: AsMade };
    if (harness === undefined) return part;
    return { ...rest, name: harness.name, arguments: { ...harness.arguments } };
  });
  return { ...message, content };
}

/** A message a plugin puts into the chat. */
interface Notice {
  readonly customType: string;
  readonly content: unknown;
  readonly details?: unknown;
  readonly display: boolean;
}

/** The end of a job in the background, which the app tells in a row (omp's `async-result`) and the plugin in XML. */
export function noticeOf<Of extends Notice>(notice: Of): Of & { readonly harness?: object } {
  const { customType, content, details } = notice;
  if (customType !== "background-task-notification") return notice;
  const { error = "", ...task } = details as Task & { readonly error?: string };
  const { type, label, status, startTime, endTime = Date.now() } = rowOf(task);
  return {
    ...notice,
    customType: "async-result",
    content: error,
    details: { jobs: [{ type, jobId: label, status, durationMs: endTime - startTime }] },
    harness: { customType, content, details },
  };
}

/** A message of the file as the plugin made it. */
export function asTold({ harness, ...notice }: Notice & { readonly harness: object }): Notice {
  return "customType" in harness ? { ...notice, ...(harness as Partial<Notice>) } : notice;
}
