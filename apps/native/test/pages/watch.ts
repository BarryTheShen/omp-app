/**
 * What is looked at after every breath of a course, on each page: nothing twice, nothing that goes and comes back, no
 * word of a reply lost, each row under the key it had; and what a page shows at rest, to compare with a page opened anew.
 */
import type { ChatSnapshot } from "../../../ui/src/chat/store";
import { type Json, textOf } from "./omp";
import type { Page } from "./pages";

interface Said {
  readonly role: string;
  readonly timestamp: number;
  readonly content: unknown;
  readonly stopReason?: string;
}

const messageOf = (entry: unknown): Said | null => {
  const { type, message } = entry as { type: string; message?: Said };
  return type === "message" && message !== undefined ? message : null;
};

/** The words of a reply, thinking too: `r12.0 r12.1`. */
const wordsOf = (message: { readonly content: unknown }): string[] =>
  (Array.isArray(message.content) ? (message.content as Json[]) : [])
    .flatMap((block) => String(block.text ?? block.thinking ?? "").split(" "))
    .filter((word) => /^[rt]\d+\.\d+$/.test(word));

const known = new WeakMap<ChatSnapshot, ReadonlyMap<string, string[]>>();

/** Where a page shows each of the person's messages. */
export function placesOf(now: ChatSnapshot): ReadonlyMap<string, string[]> {
  const places = known.get(now) ?? readPlaces(now);
  known.set(now, places);
  return places;
}

function readPlaces(now: ChatSnapshot): ReadonlyMap<string, string[]> {
  const places = new Map<string, string[]>();
  const put = (words: string, where: string): void => {
    // One of the chat's own commands, in the words omp makes of it (`wordsOf`).
    const text = words.replace(/^Say it (\d+) times\.$/, "/say $1");
    // Any other is no message, and may be sent again.
    if (text.startsWith("/") && !text.startsWith("/say ")) return;
    // Nor is the app's own word, which it may say again.
    if (text.startsWith("<app-notice")) return;
    // What was said in another program may be too much for one window, and what stood above it goes until it is read.
    if (text.startsWith("elsewhere ")) return;
    const also = places.get(text);
    if (also === undefined) places.set(text, [where]);
    else also.push(where);
  };
  for (const entry of now.entries) {
    const message = messageOf(entry);
    if (message?.role === "user") put(textOf(message.content), "chat");
  }
  for (const { text } of now.queue.taken) put(text, "taken");
  for (const text of [...now.queue.steering, ...now.queue.followUp]) put(text, "queue");
  for (const { text } of now.going) put(text, "going");
  for (const text of now.held) put(text, "held");
  return places;
}

interface Shown {
  readonly words: number;
  readonly key: string | null;
}

/** What a page shows for less than a frame nobody sees: it draws many times while an open's answers land. */
export const FRAME_MS = 16;

export class Watch {
  #before = new Map<string, Shown>();
  readonly #gone = new Map<string, number>();
  /** What stands twice, since when. */
  readonly #twice = new Map<string, number>();
  #seen: ChatSnapshot | null = null;
  readonly wrong: string[] = [];
  /**
   * The commands that have to stand once, all the while. Their words in the chat are not known to the page: once the line
   * went, it may take another message for one of them for a moment.
   */
  readonly commands = new Set<string>();

  constructor(readonly page: Page) {}

  /** The chat was moved back: what is after that place goes, and may come again. */
  forgets(): void {
    this.#before = new Map();
    this.#gone.clear();
  }

  looks(): void {
    const { now } = this.page;
    for (const [what, since] of this.#twice)
      if (Date.now() - since >= FRAME_MS && since !== Number.POSITIVE_INFINITY) {
        this.#says(what);
        this.#twice.set(what, Number.POSITIVE_INFINITY);
      }
    if (now.phase !== "live") this.commands.clear();
    if (now === this.#seen) return;
    const twice = new Set<string>();
    this.#seen = now;
    const rows = this.page.rows;
    const keys = new Set<string>();
    for (const { key } of rows) {
      if (keys.has(key)) this.#says(`two rows have the key ${key}`);
      keys.add(key);
    }
    const shown = new Map<string, Shown>();
    const keyOf = new Map<string, string>();
    for (const row of rows) {
      const message =
        row.kind === "stream" ? row.message : row.kind === "entry" ? messageOf(row.entry) : null;
      if (message === null) continue;
      const id =
        message.role === "user"
          ? textOf(message.content)
          : wordsOf(message as Said)
              .find((word) => word.startsWith("r"))
              ?.split(".")[0];
      if (id !== undefined && !keyOf.has(id)) keyOf.set(id, row.key);
    }
    for (const [text, places] of placesOf(now)) {
      if (text.startsWith("/") && !this.commands.has(text)) continue;
      if (places.length > 1) twice.add(`"${text}" stands ${places.length} times: ${places}`);
      shown.set(text, { words: 0, key: keyOf.get(text) ?? null });
    }
    const replies = now.entries.map(messageOf).filter((each) => each?.role === "assistant");
    if (now.stream !== null) replies.push(now.stream as unknown as Said);
    const written = new Map<string, number>();
    for (const reply of replies) {
      const words = wordsOf(reply as Said).filter((word) => word.startsWith("r"));
      const id = words[0]?.split(".")[0];
      if (id === undefined) continue;
      if (written.has(id) || new Set(words).size < words.length)
        twice.add(`the reply ${id} stands twice`);
      written.set(id, words.length);
      shown.set(id, { words: words.length, key: keyOf.get(id) ?? null });
    }
    for (const what of this.#twice.keys()) if (!twice.has(what)) this.#twice.delete(what);
    for (const what of twice) if (!this.#twice.has(what)) this.#twice.set(what, Date.now());
    for (const [id, was] of this.#before) {
      const is = shown.get(id);
      if (is === undefined) {
        this.#gone.set(id, Date.now());
        continue;
      }
      if (is.words < was.words)
        this.#says(`the reply ${id} had ${was.words} words and has ${is.words}`);
      // One just sent stands under the time it was sent at until omp's copy of it comes.
      if (was.key !== null && is.key !== null && was.key !== is.key && this.#isOmps(was.key, id))
        this.#says(`the row of "${id}" had the key ${was.key} and has ${is.key}`);
    }
    for (const { name: id, mayGo } of this.page.place.cuts)
      if (
        id !== null &&
        !mayGo &&
        !shown.has(id) &&
        Date.now() - (this.#gone.get(id) ?? Infinity) >= FRAME_MS
      ) {
        this.#gone.delete(id);
        this.#says(`the reply ${id}, cut off as omp ended, went from the chat`);
      }
    for (const id of shown.keys()) {
      const gone = this.#gone.get(id);
      this.#gone.delete(id);
      if (gone !== undefined && Date.now() - gone >= FRAME_MS)
        this.#says(`"${id}" went and came back`);
    }
    this.#before = shown;
  }

  /** Whether a row's key names a message as omp wrote it. */
  #isOmps(key: string, text: string): boolean {
    return (
      !key.startsWith("m:user:") ||
      this.page.place.file.entries.some(
        ({ message }) =>
          message?.role === "user" &&
          `m:user:${String(message?.timestamp)}` === key &&
          textOf(message.content) === text,
      )
    );
  }

  #says(what: string): void {
    this.wrong.push(`${this.page.name}: ${what}`);
  }
}

/** `thinks`: with the words it thought, which a window may leave out. */
const entryOf = (entry: unknown, thinks = false): unknown => {
  const { type, message, ...rest } = entry as Json & { type: string; message?: Json };
  if (message !== undefined) {
    if (message.role === "toolResult")
      return `result ${message.toolCallId} ${message.isError === true} at ${message.timestamp}`;
    // omp files one it was given by another as a line of its own kind.
    if (message.role === "custom") return `custom_message ${String(message.content)}`;
    if (message.role === "bashExecution") return `! ${message.command}: ${message.output}`;
    const calls = (Array.isArray(message.content) ? (message.content as Json[]) : [])
      .filter((block) => block.type === "toolCall")
      .map(({ id }) => id);
    const words =
      message.role === "assistant"
        ? [
            ...wordsOf(message as unknown as Said).filter(
              (word) => thinks || !word.startsWith("t"),
            ),
            ...calls,
          ].join(" ")
        : textOf(message.content);
    return `${message.role} "${words}" ${message.stopReason ?? ""} at ${message.timestamp}`;
  }
  if (type === "custom_message") return `${type} ${String(rest.content)}`;
  if (type === "compaction") return `${type} ${String(rest.summary)}`;
  if (type === "model_change") return `${type} ${String(rest.model)}`;
  if (type === "thinking_level_change") return `${type} ${String(rest.configured)}`;
  return type;
};

/** Whether a chat's line is the reply of that time. */
export const isReplyOf = (line: unknown, { time }: { readonly time: number }): boolean =>
  String(line).startsWith("assistant") && String(line).endsWith(` at ${time}`);

/** The lines of a chat. What was picked before the first message is no line of it: the chat begins with that. */
export const linesOf = (entries: readonly unknown[]): unknown[] => {
  const isPick = (entry: unknown): boolean => {
    const { type } = entry as Json;
    return type === "model_change" || type === "thinking_level_change";
  };
  // Nor is Retry one, which has no row.
  const isRetry = (entry: unknown): boolean => {
    const message = messageOf(entry);
    return message?.role === "user" && textOf(message.content).startsWith("/retry");
  };
  const first = entries.findIndex((entry) => !isPick(entry));
  const lines = first === -1 ? [] : entries.slice(first);
  return lines.filter((entry) => !isRetry(entry)).map((entry) => entryOf(entry));
};

/** What a page says of its chat, in the words two pages are compared by. */
export function saysOf(page: Page): Json {
  const { now } = page;
  return {
    phase: now.phase,
    // What did not go is told where it was sent alone.
    says: now.notices
      .map(({ text }) => text)
      .filter((text) => !text.startsWith("Could not send the answer.")),
    entries: linesOf(now.entries),
    stream: now.stream === null ? null : entryOf({ type: "message", message: now.stream }, true),
    streamDone: now.stream !== null && now.streamDone,
    tools: [...now.activeTools.keys()],
    working: now.working,
    label: now.activity?.label ?? null,
    since: now.activity?.since ?? null,
    continuing: now.continuing,
    pausedAt: now.pausedAt,
    held: now.held,
    taken: now.queue.taken.map(({ text }) => text),
    steering: now.queue.steering,
    followUp: now.queue.followUp,
    going: now.going.map(({ text }) => text),
    stopping: now.stopping,
    model: now.model?.id ?? null,
    thinkingLevel: now.thinkingLevel,
    // The phone tells the role in use by the model and the level.
    ...(page.name.startsWith("phone") ? {} : { role: now.role }),
    requests: now.requests.map(({ id }) => id),
    shell: now.shell?.input ?? null,
    todos: now.todos,
    // Once omp has ended by itself, nobody says how each of its helpers fared.
    agents: now.agents
      .filter(({ status }) => page.place.ended === 0 || status === "running")
      .map(({ id, status }) => `${id} ${status}`)
      .toSorted(),
    agentsKnown: now.agentsKnown,
    proposal: now.proposal,
  };
}
