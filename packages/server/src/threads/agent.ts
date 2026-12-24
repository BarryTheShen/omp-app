import {
  type FolderPath,
  ThreadId,
  WORK_THREAD_ANSWERED_IN_CHAT,
  WORK_THREAD_TEXT_MAX,
  WORK_THREAD_TITLE_MAX,
  WORK_THREAD_WITHDRAWN,
  type WorkThreadAuthor,
  type WorkThreadEntry,
  WorkThreadId,
  WorkThreadKind,
  WorkThreadLink,
  WorkThreadPost,
  WorkThreadStateWritten,
  type WorkThreadSummary,
  WorkThreadTags,
  withAppNotice,
} from "@omp-app/contracts";
import { type ToolCallAnswer, WorkThreadToolRequest } from "@omp-app/contracts/chat-host";
import { z } from "zod";
import { etaWords, readEta, type ThreadEtas } from "./etas";
import { WorkThreadRefused, type WorkThreadStore } from "./store";

/** The chat whose agent called: its id, its folder and its name now. */
export interface ThreadCallingChat {
  readonly threadId: ThreadId;
  readonly folder: FolderPath | null;
  readonly title: string | null;
}

const said = (text: string): ToolCallAnswer => ({ content: [{ type: "text", text }] });
const refused = (text: string): ToolCallAnswer => ({
  content: [{ type: "text", text }],
  isError: true,
});

/** A refused field, in a few words: "title: Too big: expected string to have <=200 characters". */
function issues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "call"}: ${issue.message}`)
    .join("; ");
}

/**
 * A title a chat gives a thread: one line of plain text, the thread's name in the list. Tables, figures and formulas
 * belong in its text, where the app draws them (`apps/ui/src/visuals`); in a title they show as their source.
 */
const AgentTitle = z.string().refine((title) => !/[\r\n]|```|~~~|\$\$|\|\s*:?-{3,}/.test(title), {
  message:
    "a thread's title is one line of plain text: put tables, figures and formulas in its text",
});

const OpenParams = z.object({
  title: AgentTitle,
  kind: WorkThreadKind.exclude(["new", "briefing"]),
  // The person may open a thread with its title only; a chat says what it is about.
  text: z.string().trim().min(1),
  parent: WorkThreadId.optional(),
  tags: WorkThreadTags.optional(),
  /** When the person will have it, as `readEta` takes it. */
  eta: z.string().max(60).optional(),
  /** Another chat the thread is for: it owns the thread and is told at once; the opener hears of its updates. */
  chat: ThreadId.optional(),
});

/** The source of notices one chat's agent sends another about a Workbench thread: a teammate's, not the person's. */
export const CHAT_THREAD_NOTICE_SOURCE = "chat-thread";
/** How much of an update's text a notice to the other chat carries; the thread holds the rest. */
const RELAYED_TEXT = 2_000;

/**
 * What lets one chat's agent open a thread for another and the two hear of each other's posts in it (the owner, Dec 19:
 * "have it be possible for agents to create threads for other agents"). Absent: a chat opens threads for itself only.
 */
export interface ThreadRelay {
  /** Hands a notice to a chat: now, or once it is free. Throws when the chat is gone. */
  readonly tell: (threadId: ThreadId, text: string) => Promise<void>;
  /** Whether there is such a chat. */
  readonly known: (threadId: ThreadId) => Promise<boolean>;
  readonly titleOf: (threadId: ThreadId) => Promise<string | null>;
}

const named = (threadId: ThreadId, title: string | null): string =>
  title === null ? `chat ${threadId}` : `chat "${title}" (${threadId})`;
const cut = (text: string): string =>
  text.length <= RELAYED_TEXT
    ? text
    : `${text.slice(0, RELAYED_TEXT)}… (the rest is in the thread)`;
const SplitParams = z.object({
  id: WorkThreadId,
  pieces: z
    .array(OpenParams.omit({ parent: true, tags: true, eta: true }))
    .min(2)
    .max(8),
});
const ReadParams = z.object({
  id: WorkThreadId.optional(),
  state: WorkThreadStateWritten.optional(),
});
const IdParams = z.object({ id: WorkThreadId });
const UpdateParams = z.object({
  id: WorkThreadId,
  kind: WorkThreadKind.exclude(["new", "briefing"]).optional(),
  tags: WorkThreadTags.optional(),
  title: AgentTitle.pipe(z.string().trim().min(1).max(WORK_THREAD_TITLE_MAX)).optional(),
  eta: z.string().max(60).optional(),
});
const StateParams = z.object({ id: WorkThreadId, state: WorkThreadStateWritten });
const ResolveParams = z.object({
  id: WorkThreadId,
  ask: z.string().min(1).max(64).optional(),
  text: z.string().trim().min(1).max(WORK_THREAD_TEXT_MAX),
  withdraw: z.boolean().optional(),
});
const LinkParams = z.object({
  id: WorkThreadId,
  kind: z.enum(["commit", "issue", "release", "url", "chat", "thread"]),
  sha: z.string().optional(),
  repo: z.string().optional(),
  url: z.string().optional(),
  title: z.string().optional(),
  version: z.string().optional(),
  chat: z.string().optional(),
  /** The other Workbench thread a `thread` link names. */
  thread: z.string().optional(),
});

/** Who wrote an entry, as this chat's agent reads it. */
function whoIn(by: WorkThreadAuthor, chat: ThreadId): string {
  if (by.kind === "person") return "the user";
  if (by.kind === "app") return "the app";
  return by.threadId === chat
    ? "this chat"
    : `chat ${by.threadId}${by.title === null ? "" : ` "${by.title}"`}`;
}

const ownerIn = (summary: WorkThreadSummary, chat: ThreadId): string =>
  summary.owner === null
    ? "no chat (the main chat takes it)"
    : summary.owner === chat
      ? "this chat"
      : `chat ${summary.owner}`;

const progressIn = (summary: WorkThreadSummary): string =>
  summary.progress === null ? "" : `, ${summary.progress.done}/${summary.progress.total}`;

/**
 * What a thread the person opened still needs from its chat before anything else: a kind (it is still `new`) and a name
 * (its title is still the start of their message); null once it has both. The opening notice says it, and so does every
 * reply the chat makes in the thread until it is done, with the shell's way for a chat whose `thread_update` is older
 * than these fields (a chat started before its tools could change while it runs).
 */
export function stillNeeds(summary: WorkThreadSummary): string | null {
  const kind = summary.kind === "new";
  const name = summary.named === "first-words";
  if (!kind && !name) return null;
  const has =
    kind && name
      ? "no kind, and its title is the start of the user's message"
      : kind
        ? "no kind"
        : "the start of the user's message as its title";
  const give = [
    kind ? "the kind that fits (bug, feature, task or question)" : null,
    name ? "a short name for what it is about, as the user would say it" : null,
  ].filter((part) => part !== null);
  const fields = [kind ? "kind" : null, name ? "title" : null].filter((part) => part !== null);
  const flags = [kind ? "--kind <kind>" : null, name ? "--title '<name>'" : null].filter(
    (part) => part !== null,
  );
  return `Thread ${summary.id} still has ${has}: give it ${give.join(" and ")} now, with thread_update (${fields.join(", ")}). If your thread_update has no ${fields.join(" or ")}, run in your shell: omp-app thread ${summary.id} ${flags.join(" ")}`;
}

/**
 * What a chat is told with each update of a thread of real work that has no time: the person has to ask when they will
 * have it. Null once it has one, and while the thread waits on them.
 */
function needsEta(summary: WorkThreadSummary, etas: ThreadEtas | undefined): string | null {
  const work = summary.kind === "bug" || summary.kind === "feature" || summary.kind === "task";
  if (etas === undefined || !work || summary.state === "closed" || summary.unanswered > 0)
    return null;
  if (etas.get(summary.id) !== null) return null;
  return `Thread ${summary.id} has no time yet: say with eta when the user will have it ("+90m", "+2h", an ISO time with its zone). If your thread_update has no eta, run in your shell: omp-app thread ${summary.id} --eta +90m`;
}

/** One row of the list as the agent reads it. */
function rowOf(summary: WorkThreadSummary, chat: ThreadId): string {
  const waits = summary.unanswered === 0 ? "" : `, ${summary.unanswered} question(s) unanswered`;
  const under = (summary.parent ?? null) === null ? "" : `, sub-thread of ${summary.parent}`;
  const tags = (summary.tags ?? []).length === 0 ? "" : `, tags ${(summary.tags ?? []).join(", ")}`;
  return `- ${summary.id} [${summary.state}${progressIn(summary)}] ${summary.kind}: "${summary.title}", owner ${ownerIn(summary, chat)}${waits}${under}${tags}`;
}

/** One entry of a timeline as the agent reads it; a message's images by where their files are (`imagePath`). */
function entryLines(
  entry: WorkThreadEntry,
  chat: ThreadId,
  imagePath: (name: string) => string,
): string {
  const head = `${entry.id} ${new Date(entry.at).toISOString()} ${whoIn(entry.by, chat)}`;
  const images =
    (entry.type === "created" || entry.type === "message") && (entry.images?.length ?? 0) > 0
      ? `\n[images, open with your read tool: ${(entry.images ?? []).map((image) => imagePath(image.name)).join(", ")}]`
      : "";
  switch (entry.type) {
    case "created":
      return `${head} opened it (${entry.kind}):\n${entry.text}${images}`;
    case "update": {
      const bar =
        entry.progress === undefined ? "" : ` (${entry.progress.done}/${entry.progress.total})`;
      return `${head} update${bar}:\n${entry.text}`;
    }
    case "progress":
      return `${head} progress ${entry.progress.done}/${entry.progress.total}`;
    case "question":
      return `${head} asked (ask ${entry.id}):\n${entry.questions.map((question) => `- ${question.id}: ${question.question}`).join("\n")}`;
    case "answer":
      return `${head} answered ${entry.questionId} of ask ${entry.ask}: ${
        entry.answer.skipped
          ? "skipped"
          : [
              ...entry.answer.picked,
              ...(entry.answer.typed === undefined ? [] : [entry.answer.typed]),
            ].join("; ")
      }${entry.answer.note === undefined ? "" : ` (note: ${entry.answer.note})`}`;
    case "sent":
      return `${head} sent the answers to ${entry.questionIds.join(", ")} of ask ${entry.ask}`;
    case "message":
      return `${head} wrote:\n${entry.text}${images}`;
    case "link":
      return `${head} linked ${JSON.stringify(entry.link)}`;
    case "state":
      return `${head} set it ${entry.state}`;
    case "owner":
      return `${head} handed it to ${entry.owner === null ? "no chat" : entry.owner === chat ? "this chat" : `chat ${entry.owner}`}`;
    case "kind":
      return `${head} made it a ${entry.kind}`;
    case "parent":
      return entry.parent === null
        ? `${head} took it out of its parent thread`
        : `${head} put it under thread ${entry.parent}`;
    case "tags":
      return entry.tags.length === 0
        ? `${head} took its tags off`
        : `${head} tagged it ${entry.tags.join(", ")}`;
    case "title":
      return `${head} named it "${entry.title}"`;
  }
}

/** The link a `thread_link` call names, checked by the contract. */
function linkOf(params: z.infer<typeof LinkParams>): unknown {
  switch (params.kind) {
    case "commit":
      return {
        kind: "commit",
        sha: params.sha,
        ...(params.repo === undefined ? {} : { repo: params.repo }),
      };
    case "issue":
    case "url":
      return {
        kind: params.kind,
        url: params.url,
        ...(params.title === undefined ? {} : { title: params.title }),
      };
    case "release":
      return { kind: "release", version: params.version };
    case "chat":
      return { kind: "chat", threadId: params.chat, title: params.title ?? null };
    case "thread":
      return {
        kind: "thread",
        id: params.thread,
        ...(params.title === undefined ? {} : { title: params.title }),
      };
  }
}

/**
 * Answers a chat's `thread_*` call from Workbench. A thread an agent opens is its chat's; only that chat asks in it, so
 * the answers come back to the agent that asked. A subagent only reads. Every entry names the chat. `call` names the call
 * the same after the server was replaced: the chat's host asks again what the server before could not answer any more, and
 * what that one posted already is not posted twice.
 */
export async function answerThreadCall(
  store: WorkThreadStore,
  chat: ThreadCallingChat,
  raw: unknown,
  relay?: ThreadRelay,
  call?: string,
  etas?: ThreadEtas,
): Promise<ToolCallAnswer> {
  const request = WorkThreadToolRequest.safeParse(raw);
  if (!request.success) return refused(`Not a Workbench call: ${issues(request.error)}`);
  const { tool, agent, params } = request.data;
  if (tool !== "thread_read" && agent === "sub") {
    return refused(
      "A subagent only reads Workbench (thread_read); the chat's own agent changes it.",
    );
  }
  const by: WorkThreadAuthor = { kind: "chat", threadId: chat.threadId, title: chat.title };
  const thread = (id: WorkThreadId): WorkThreadSummary => {
    const summary = store.read(id)?.summary;
    if (summary === undefined)
      throw new WorkThreadRefused(`There is no thread ${id}; thread_read lists them.`);
    return summary;
  };
  /** One of the things this call does (its entry's type, which of several): the same name when it is asked again. */
  const part = (name: string): string | undefined =>
    call === undefined ? undefined : `${call}:${name}`;
  const post = async (id: WorkThreadId, value: unknown, which = ""): Promise<WorkThreadEntry> => {
    const parsed = WorkThreadPost.safeParse(value);
    if (!parsed.success) throw new WorkThreadRefused(issues(parsed.error));
    const { data } = parsed;
    return (await store.post(thread(id).id, data, by, [], part(data.type + which))).entry;
  };
  /** A reply's words, then what the thread still needs before anything else (`stillNeeds`). */
  const withNeeds = (text: string, id: WorkThreadId): ToolCallAnswer =>
    said(
      [text, stillNeeds(thread(id)) ?? needsEta(thread(id), etas)]
        .filter((line) => line !== null)
        .join("\n"),
    );
  /** A time the call gives a thread, read before anything is posted; undefined when it gives none. */
  const etaIn = (written: string | undefined): number | null | undefined => {
    if (written === undefined) return undefined;
    if (etas === undefined) throw new WorkThreadRefused("eta: this server keeps no times");
    return readEta(written, Date.now());
  };
  /** Gives a thread its time; what it is now, in words. */
  const setEta = async (id: WorkThreadId, at: number | null): Promise<string> => {
    await etas?.set(id, at);
    return at === null
      ? `Thread ${id} has no time now.`
      : `Thread ${id} is due ${etaWords(at, Date.now())}.`;
  };
  /**
   * In a thread one chat opened for another, what one of them posted reaches the other: the owner's updates, asks and
   * state go to the chat that opened it, the opener's updates to the owner. Never the person's words (the port sends those).
   * A notice that cannot be handed over leaves the post in the thread. `of`: the type of the entry it tells of.
   */
  const relayPost = async (id: WorkThreadId, of: string, what: string): Promise<void> => {
    if (relay === undefined) return;
    const told = part(of);
    if (told !== undefined && store.taken(told)?.told === true) return;
    const summary = thread(id);
    const first = store.read(id)?.entries[0];
    const opener = first?.type === "created" && first.by.kind === "chat" ? first.by.threadId : null;
    const owner = summary.owner;
    if (opener === null || owner === null || opener === owner) return;
    const to = chat.threadId === owner ? opener : chat.threadId === opener ? owner : null;
    if (to === null) return;
    const role =
      to === opener
        ? `Thread ${id} "${summary.title}", which this chat opened for ${named(owner, await relay.titleOf(owner))}`
        : `Thread ${id} "${summary.title}", which ${named(opener, await relay.titleOf(opener))} opened for this chat`;
    await relay
      .tell(to, withAppNotice(CHAT_THREAD_NOTICE_SOURCE, `${role}: ${what}`))
      .then(() => (told === undefined ? undefined : store.told(told)))
      .catch(() => undefined);
  };
  try {
    switch (tool) {
      case "thread_open": {
        const parsed = OpenParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const { tags, chat: forChat, eta, ...opening } = parsed.data;
        const at = etaIn(eta);
        const other = forChat !== undefined && forChat !== chat.threadId ? forChat : null;
        if (forChat !== undefined && other === null)
          return refused("Leave `chat` out to open a thread for this chat.");
        if (other !== null && relay === undefined)
          return refused("This server opens threads for this chat only.");
        if (other !== null && opening.parent !== undefined)
          return refused("A thread for another chat stands on its own: leave `parent` out.");
        if (other !== null && !(await relay?.known(other)))
          return refused(`There is no chat ${other}; thread_read lists the chats with their ids.`);
        const owner = other ?? chat.threadId;
        const opened = part("open");
        const summary = await store
          .open({ ...opening, owner }, by, [], opened)
          .catch((error: unknown) => {
            if (error instanceof z.ZodError) throw new WorkThreadRefused(issues(error));
            throw error;
          });
        if (tags !== undefined && tags.length > 0)
          await post(summary.id, { type: "tags", tags: [...new Set(tags)] });
        const due = at === undefined ? null : await setEta(summary.id, at);
        if (other === null || relay === undefined)
          return withNeeds(
            [
              `Opened thread ${summary.id} "${summary.title}". Post to it with its id: ${summary.id}.`,
              due,
            ]
              .filter((line) => line !== null)
              .join(" "),
            summary.id,
          );
        const notice = withAppNotice(
          CHAT_THREAD_NOTICE_SOURCE,
          [
            `Thread ${summary.id} "${summary.title}" (${summary.kind}) was opened for this chat by ${named(chat.threadId, chat.title)}:`,
            "",
            opening.text,
            "",
            `It is this chat's thread: do the work, post updates and the result in it (thread_update), ask the user there if you need them (thread_ask), and close it when done (thread_state). ${named(chat.threadId, chat.title)} hears of each update, question and close.`,
          ].join("\n"),
        );
        const told = opened !== undefined && store.taken(opened)?.told === true;
        const reached = await (told ? Promise.resolve() : relay.tell(other, notice)).then(
          () => null,
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
        if (reached === null && opened !== undefined) await store.told(opened);
        const otherName = named(other, await relay.titleOf(other));
        return said(
          reached === null
            ? `Opened thread ${summary.id} "${summary.title}" for ${otherName}; it was told. Its updates, questions and close reach this chat as notices; post in the thread (thread_update) to add to it.`
            : `Opened thread ${summary.id} "${summary.title}" for ${otherName}, but it could not be told: ${reached}`,
        );
      }
      case "thread_read": {
        const parsed = ReadParams.safeParse(params ?? {});
        if (!parsed.success) return refused(issues(parsed.error));
        if (parsed.data.id === undefined) {
          const rows = store
            .list()
            .filter(
              (summary) => parsed.data.state === undefined || summary.state === parsed.data.state,
            );
          // The chats with threads, latest first: the ids an agent opens a thread for another chat with.
          const chats: string[] = [];
          if (relay !== undefined) {
            const seen = new Set<ThreadId>([chat.threadId]);
            for (const summary of store.list()) {
              if (summary.owner === null || seen.has(summary.owner)) continue;
              seen.add(summary.owner);
              chats.push(`- ${named(summary.owner, await relay.titleOf(summary.owner))}`);
              if (chats.length === 20) break;
            }
          }
          return said(
            [
              rows.length === 0
                ? "No threads."
                : `${rows.length} thread(s):\n${rows.map((row) => rowOf(row, chat.threadId)).join("\n")}`,
              ...(chats.length === 0
                ? []
                : [
                    "",
                    "Other chats (thread_open with `chat` opens a thread for one of them):",
                    ...chats,
                  ]),
            ].join("\n"),
          );
        }
        const read = store.read(parsed.data.id);
        if (read === null)
          return refused(`There is no thread ${parsed.data.id}; thread_read lists them.`);
        return said(
          [
            rowOf(read.summary, chat.threadId).slice(2),
            ...read.summary.links.map((link) => `link: ${JSON.stringify(link)}`),
            "",
            ...read.entries.map((entry) =>
              entryLines(entry, chat.threadId, (name) => store.imagePath(read.summary.id, name)),
            ),
          ].join("\n"),
        );
      }
      case "thread_update": {
        const parsed = UpdateParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const { id, kind, tags, title, eta } = parsed.data;
        const { text, progress } = params as { text?: unknown; progress?: unknown };
        const at = etaIn(eta);
        // A thread the person opened has no kind yet (`new`): the chat gives it one, alone or with an update.
        if (kind !== undefined && kind !== thread(id).kind) await post(id, { type: "kind", kind });
        const next = tags === undefined ? undefined : [...new Set(tags)];
        if (next !== undefined && JSON.stringify(next) !== JSON.stringify(thread(id).tags ?? []))
          await post(id, { type: "tags", tags: next });
        // A name the person gave stands: a chat names a thread that carries their first words, or renames its own.
        const before = thread(id);
        const keptName = title !== undefined && before.named === "person" && title !== before.title;
        if (title !== undefined && !keptName && title !== before.title)
          await post(id, { type: "title", title });
        const lines = [
          kind === undefined ? null : `Thread ${id} is a ${kind} now.`,
          title === undefined
            ? null
            : keptName
              ? `Thread ${id} keeps the name the user gave it, "${before.title}".`
              : `Thread ${id} is named "${title}" now.`,
          next === undefined
            ? null
            : next.length === 0
              ? `Thread ${id} has no tags now.`
              : `Thread ${id} is tagged ${next.join(", ")}.`,
          at === undefined ? null : await setEta(thread(id).id, at),
        ].filter((line) => line !== null);
        if (lines.length > 0 && text === undefined && progress === undefined)
          return withNeeds(lines.join(" "), id);
        const entry = await post(id, {
          type: "update",
          text,
          ...(progress === undefined ? {} : { progress }),
        });
        if (typeof text === "string" && text.trim() !== "")
          await relayPost(id, "update", `it posted an update:\n\n${cut(text)}`);
        return withNeeds([`Posted ${entry.id} to thread ${id}.`, ...lines].join(" "), id);
      }
      case "thread_ask": {
        const parsed = IdParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const summary = thread(parsed.data.id);
        if (summary.owner !== chat.threadId) {
          return refused(
            `Thread ${summary.id} is ${ownerIn(summary, chat.threadId)}'s: only the chat that owns a thread asks in it, so the answers come back to it.`,
          );
        }
        const questions = ((params as { questions?: unknown }).questions ?? []) as unknown[];
        const entry = await post(summary.id, {
          type: "question",
          questions: Array.isArray(questions)
            ? questions.map((question) =>
                typeof question === "object" && question !== null
                  ? { options: [], multi: false, ...question }
                  : question,
              )
            : questions,
        });
        await relayPost(
          summary.id,
          "question",
          `it asks the user (ask ${entry.id}); the thread waits on their answer.`,
        );
        return withNeeds(
          `Asked in thread ${summary.id} (ask ${entry.id}). The user answers when they have time; the answers reach this chat as one notice from the thread. Keep working on what does not depend on them, and do not ask again.`,
          summary.id,
        );
      }
      case "thread_state": {
        const parsed = StateParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const was = thread(parsed.data.id).state;
        const set = part("state");
        const again = set !== undefined && store.taken(set) !== null;
        await post(parsed.data.id, { type: "state", state: parsed.data.state });
        if (was !== parsed.data.state || again)
          await relayPost(
            parsed.data.id,
            "state",
            parsed.data.state === "closed"
              ? "it closed the thread (thread_read with its id has the whole timeline)."
              : "it opened the thread again.",
          );
        return said(`Thread ${parsed.data.id} is ${parsed.data.state} now.`);
      }
      case "thread_resolve": {
        const parsed = ResolveParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const { id, text, withdraw } = parsed.data;
        const summary = thread(id);
        if (summary.owner !== chat.threadId) {
          return refused(
            `Thread ${summary.id} is ${ownerIn(summary, chat.threadId)}'s: only the chat that asked resolves its questions.`,
          );
        }
        const askIds =
          parsed.data.ask === undefined
            ? (store.read(id)?.entries ?? []).flatMap((entry) =>
                entry.type === "question" ? [entry.id] : [],
              )
            : [parsed.data.ask];
        const resolved: string[] = [];
        const given: string[] = [];
        for (const askId of askIds) {
          const ask = store.askOf(id, askId);
          if (ask === null) return refused(`There is no ask ${askId} in thread ${id}.`);
          const open = ask.questions.filter((question) => !ask.sent.has(question.id));
          if (open.length === 0) continue;
          for (const question of open) {
            const held = ask.answers.get(question.id);
            if (held !== undefined) {
              // What the person answered in the thread stands; it was only not sent yet.
              given.push(
                `- ${question.id} of ask ${askId}: ${
                  held.skipped
                    ? "skipped"
                    : [...held.picked, ...(held.typed === undefined ? [] : [held.typed])].join("; ")
                }`,
              );
              continue;
            }
            await post(
              id,
              {
                type: "answer",
                ask: askId,
                questionId: question.id,
                // Withdrawn: no answer of the person's, the chat's reason in the note; answered: their words.
                answer:
                  withdraw === true
                    ? { picked: [], note: `${WORK_THREAD_WITHDRAWN} ${text}`, skipped: true }
                    : {
                        picked: [],
                        typed: text,
                        note: WORK_THREAD_ANSWERED_IN_CHAT,
                        skipped: false,
                      },
              },
              `:${askId}:${question.id}`,
            );
            resolved.push(`${question.id} of ask ${askId}`);
          }
          await post(
            id,
            { type: "sent", ask: askId, questionIds: open.map((one) => one.id) },
            askId,
          );
        }
        if (resolved.length === 0 && given.length === 0)
          return said(`Thread ${id} has no questions still open.`);
        return said(
          [
            resolved.length === 0
              ? `No question of thread ${id} was left without an answer.`
              : `${withdraw === true ? "Withdrew" : "Resolved"} in thread ${id}: ${resolved.join(", ")}.`,
            ...(given.length === 0
              ? []
              : ["The user had already answered these in the thread:", ...given]),
          ].join("\n"),
        );
      }
      case "thread_link": {
        const parsed = LinkParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const link = WorkThreadLink.safeParse(linkOf(parsed.data));
        if (!link.success) return refused(issues(link.error));
        // A thread link names a thread there is, under its title unless given another.
        const value =
          link.data.kind === "thread"
            ? { ...link.data, title: link.data.title ?? thread(link.data.id).title }
            : link.data;
        await post(parsed.data.id, { type: "link", link: value });
        return withNeeds(`Linked to thread ${parsed.data.id}.`, parsed.data.id);
      }
      case "thread_split": {
        const parsed = SplitParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const from = thread(parsed.data.id);
        // One level: a sub-thread's pieces go under its own parent.
        const parent = from.parent ?? from.id;
        const opened: WorkThreadSummary[] = [];
        for (const [at, piece] of parsed.data.pieces.entries())
          opened.push(
            await store.open({ ...piece, owner: chat.threadId, parent }, by, [], part(`open${at}`)),
          );
        // The parent's note is read by the person: titles only. The chat gets the ids to post in each.
        const titles = opened.map((one) => `- ${one.title}`).join("\n");
        await post(parent, { type: "update", text: `Split into sub-threads:\n${titles}` });
        const lines = opened.map((one) => `- ${one.id} "${one.title}"`).join("\n");
        return said(
          `Split thread ${parent} into ${opened.length} sub-threads:\n${lines}\nWork and post in each with its id; the parent stays open over them.`,
        );
      }
    }
  } catch (error) {
    if (error instanceof WorkThreadRefused) return refused(error.message);
    throw error;
  }
}
