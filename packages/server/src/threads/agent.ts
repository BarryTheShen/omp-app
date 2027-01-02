import {
  type Agent,
  type AgentJob,
  AppFailure,
  type FolderPath,
  type SessionFilePath,
  splitAttached,
  ThreadId,
  WORK_THREAD_ANSWERED_IN_CHAT,
  WORK_THREAD_SHARES_MAX,
  WORK_THREAD_TEXT_MAX,
  WORK_THREAD_TITLE_MAX,
  WORK_THREAD_WITHDRAWN,
  type WorkThreadAuthor,
  type WorkThreadEntry,
  WorkThreadId,
  WorkThreadKind,
  WorkThreadLink,
  WorkThreadPost,
  type WorkThreadQuestion,
  WorkThreadQuestionType,
  WorkThreadStateWritten,
  type WorkThreadSummary,
  WorkThreadTags,
  withAppNotice,
} from "@omp-app/contracts";
import { type ToolCallAnswer, WorkThreadToolRequest } from "@omp-app/contracts/chat-host";
import { z } from "zod";
import { type Found, type Quotes, quoteLines, quotesAsked } from "../authority/quotes";
import { etaWords, readEta, type ThreadEtas } from "./etas";
import { planOptions, type ThreadPlans } from "./plans";
import { type QuestionClocks, readAfter } from "./question-clocks";
import type { QuestionTypes } from "./question-types";
import { withFilePaths } from "./sent-files";
import { askerOf, type SharedThreads } from "./shared";
import { WorkThreadRefused, type WorkThreadStore } from "./store";
import { goingOn, noticeId, setIn, titled } from "./words";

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
  /** Another chat that works in this chat's thread too (`SharedThreads`). */
  share_with: ThreadId.optional(),
  /** An agent, by its name or id, that gets this as a job: a fresh chat of its own does it in this thread. */
  agent: z.string().trim().min(1).max(64).optional(),
  /** The app itself lacks this, or has it with a fault: the thread is for the chat that takes the feature requests. */
  request: z.boolean().optional(),
  /** An open request that asks for the same: the chat joins it instead of opening another. */
  same: WorkThreadId.optional(),
});

/** The source of notices one chat's agent sends another about a Workbench thread: a teammate's, not the person's. */
export const CHAT_THREAD_NOTICE_SOURCE = "chat-thread";
/** How much of an update's text a notice to the other chat carries; the thread holds the rest. */
const RELAYED_TEXT = 2_000;

/**
 * What lets one chat's agent open a thread for another and the two hear of each other's posts in it (Dec 19). Absent: a
 * chat opens threads for itself only.
 */
export interface ThreadRelay {
  /**
   * Hands a notice to a chat: now, or once it is free. Throws when the chat is gone. `id`: the same for the same notice,
   * which the chat takes once (`noticeId`).
   */
  readonly tell: (threadId: ThreadId, text: string, id?: string) => Promise<void>;
  /**
   * Hands it one that asks nothing of it: as `tell`, unless the chat is a persistent agent that sleeps (it was summarised
   * in a quiet hour), which reads it with its next turn. Whether it waits for that.
   */
  readonly news: (threadId: ThreadId, text: string, id?: string) => Promise<boolean>;
  /** Whether there is such a chat. */
  readonly known: (threadId: ThreadId) => Promise<boolean>;
  readonly titleOf: (threadId: ThreadId) => Promise<string | null>;
}

/** The posts in a shared thread that ask nothing of its other chats, by the `of` they are told with. */
const NEWS: ReadonlySet<string> = new Set([
  "title",
  "update",
  "update:unshare",
  "update:same",
  "question",
]);

/** The agents a chat can hand a job to (`agents/runtime.ts`). */
export interface ThreadAgents {
  /** Those that take jobs from other chats. */
  readonly list: () => Promise<readonly Pick<Agent, "id" | "name" | "about">[]>;
  /** Opens the job's thread in the chat's name; refuses, with why, an agent that takes none. */
  readonly hand: (
    agent: string,
    given: {
      readonly title: string;
      readonly kind: WorkThreadKind;
      readonly text: string;
      readonly tags?: readonly string[];
      readonly by: WorkThreadAuthor;
      readonly from: string;
      readonly quotes: Found | null;
      readonly call?: string;
    },
  ) => Promise<AgentJob>;
}

export const namedChat = (threadId: ThreadId, title: string | null): string =>
  title === null ? `chat ${threadId}` : `chat ${titled(title)} (${threadId})`;

/** How the chats of a shared thread work in it, as each is told once it shares one; `lead`: the chat that owns it. */
export function sharedRules(lead: string): string {
  return `It stands in the Workbench of each of its chats. Each of you posts in it (thread_update), asks the user there (thread_ask), ticks its steps, names and closes it; what one of you or the user writes there reaches the others as a notice. Say in it which part you take before you begin one, so that nothing is done twice, and end a step's name with " @me" or " @<chat id>" to show whose it is. What the user writes there is for ${lead} to answer, as it leads the thread, unless it is meant for another of you.`;
}
const cut = (text: string): string =>
  text.length <= RELAYED_TEXT
    ? text
    : `${text.slice(0, RELAYED_TEXT)}… (the rest is in the thread)`;
const SplitParams = z.object({
  id: WorkThreadId,
  pieces: z
    .array(
      OpenParams.omit({
        parent: true,
        tags: true,
        eta: true,
        share_with: true,
        agent: true,
        request: true,
        same: true,
      }),
    )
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
  share_with: ThreadId.optional(),
  unshare: ThreadId.optional(),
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
  /** A page: another program's address (`sms:`, an app's own) would open that program behind a label the chat chose. */
  url: z.url({ protocol: /^https?$/, error: "expected an http or https address" }).optional(),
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
    : `chat ${by.threadId}${by.title === null ? "" : ` ${titled(by.title)}`}`;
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
 * have it. Null once it has one, while the thread waits on them, and with all its steps done: it is closed next.
 */
function needsEta(summary: WorkThreadSummary, etas: ThreadEtas | undefined): string | null {
  const work = summary.kind === "bug" || summary.kind === "feature" || summary.kind === "task";
  if (etas === undefined || !work || summary.state === "closed" || summary.unanswered > 0)
    return null;
  if (etas.get(summary.id) !== null) return null;
  if (summary.progress !== null && summary.progress.done === summary.progress.total) return null;
  return `Thread ${summary.id} has no time yet: say with eta when the user will have it ("+90m", "+2h", an ISO time with its zone). If your thread_update has no eta, run in your shell: omp-app thread ${summary.id} --eta +90m`;
}

/** One row of the list as the agent reads it; `others`: the chats the thread is shared with, its owner aside. */
function rowOf(
  summary: WorkThreadSummary,
  chat: ThreadId,
  others: readonly ThreadId[] = [],
): string {
  const shared =
    others.length === 0
      ? ""
      : `, shared with ${others.map((one) => (one === chat ? "this chat" : `chat ${one}`)).join(" and ")}`;
  const waits = summary.unanswered === 0 ? "" : `, ${summary.unanswered} question(s) unanswered`;
  const under = (summary.parent ?? null) === null ? "" : `, sub-thread of ${summary.parent}`;
  const tags = (summary.tags ?? []).length === 0 ? "" : `, tags ${(summary.tags ?? []).join(", ")}`;
  return `- ${summary.id} [${summary.state}${progressIn(summary)}] ${summary.kind}: ${titled(summary.title)}, owner ${ownerIn(summary, chat)}${shared}${waits}${under}${tags}`;
}

/**
 * One entry of a timeline as the agent reads it, its author's words set in under who wrote them (`setIn`); a message's
 * images by where their files are (`imagePath`), and what a question that has no answer yet needs of the person, and
 * until when (`needs`; null for one that has its answer).
 */
function entryLines(
  entry: WorkThreadEntry,
  chat: ThreadId,
  imagePath: (name: string) => string,
  needs: (ask: string, question: WorkThreadQuestion) => string | null,
): string {
  const head = `${entry.id} ${new Date(entry.at).toISOString()} ${whoIn(entry.by, chat)}`;
  const images =
    (entry.type === "created" || entry.type === "message") && (entry.images?.length ?? 0) > 0
      ? `\n[images, open with your read tool: ${(entry.images ?? []).map((image) => imagePath(image.name)).join(", ")}]`
      : "";
  switch (entry.type) {
    case "created":
      return `${head} opened it (${entry.kind}):\n${setIn(entry.text)}${images}`;
    case "update": {
      const bar =
        entry.progress === undefined ? "" : ` (${entry.progress.done}/${entry.progress.total})`;
      return `${head} update${bar}:\n${setIn(entry.text)}`;
    }
    case "progress":
      return `${head} progress ${entry.progress.done}/${entry.progress.total}`;
    case "question":
      return `${head} asked (ask ${entry.id}):\n${entry.questions
        .map((question) => {
          const still = needs(entry.id, question);
          return setIn(
            `- ${question.id}${still === null ? "" : ` (${still})`}: ${question.question}`,
          );
        })
        .join("\n")}`;
    case "answer": {
      const { skipped, picked, typed, note } = entry.answer;
      const said = skipped
        ? "skipped"
        : [...picked, ...(typed === undefined ? [] : [typed])].join("; ");
      return `${head} answered ${goingOn(entry.questionId)} of ask ${entry.ask}:\n${setIn(
        `${said}${note === undefined ? "" : ` (note: ${note})`}`,
      )}`;
    }
    case "sent":
      return `${head} sent the answers to ${goingOn(entry.questionIds.join(", "))} of ask ${entry.ask}`;
    case "message":
      return `${head} wrote:\n${setIn(entry.text)}${images}`;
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
      return `${head} named it ${titled(entry.title)}`;
  }
}

/**
 * The entries with the files the person attached named by where they lie: each was put with the chat that led the thread
 * then, or with the main chat where none did. Those of a chat that is gone went with it, and stay as they are, and so do
 * those of `here`: the chat that asks, whose tools open its own by the address a message names them by.
 */
async function byFilePaths(
  entries: readonly WorkThreadEntry[],
  mainChat: ThreadId | null,
  chatFile: (chat: ThreadId) => Promise<SessionFilePath | undefined>,
  here: ThreadId,
): Promise<readonly WorkThreadEntry[]> {
  let lead: ThreadId | null = null;
  const named: WorkThreadEntry[] = [];
  for (const entry of entries) {
    if (entry.type === "created" || entry.type === "owner") lead = entry.owner;
    const chat = lead ?? mainChat;
    const file =
      (entry.type === "created" || entry.type === "message") &&
      chat !== null &&
      chat !== here &&
      splitAttached(entry.text).files.length > 0
        ? await chatFile(chat)
        : undefined;
    named.push(
      file !== undefined && "text" in entry
        ? { ...entry, text: withFilePaths(entry.text, file) }
        : entry,
    );
  }
  return named;
}

/** When a question goes ahead by itself, as its chat wrote it, and how that is taken back. */
interface GoesAhead {
  readonly after: string;
  readonly undo: string;
}

/** The longest `undo`: one line under the question. */
const UNDO_MAX = 300;

/**
 * The questions a `thread_ask` call asks, as a thread keeps them, and what is kept beside them: what each needs of the
 * person (`type`, `QuestionTypes`; a chat of the version before does not say it), which go ahead by themselves (`after`
 * and `undo`, `QuestionClocks`), and which one is the plan (`plan`, `ThreadPlans`).
 */
function askedIn(params: unknown): {
  readonly questions: unknown;
  readonly asked: ReadonlyMap<string, WorkThreadQuestionType>;
  readonly ahead: ReadonlyMap<string, GoesAhead>;
  readonly plan: string | null;
} {
  const { questions = [] } = params as { questions?: unknown };
  const asked = new Map<string, WorkThreadQuestionType>();
  const ahead = new Map<string, GoesAhead>();
  let planned: string | null = null;
  if (!Array.isArray(questions)) return { questions, asked, ahead, plan: planned };
  const kept = questions.map((question: unknown) => {
    if (typeof question !== "object" || question === null) return question;
    const { type, after, undo, plan, ...own } = question as Record<string, unknown>;
    const id = typeof own.id === "string" ? own.id.trim() : "";
    if (type !== undefined) {
      const read = WorkThreadQuestionType.safeParse(type);
      if (!read.success)
        throw new WorkThreadRefused('a question\'s type is "decide", "tell" or "do"');
      asked.set(id, read.data);
    }
    if (after !== undefined || undo !== undefined) {
      if (typeof after !== "string" || typeof undo !== "string" || undo.trim() === "")
        throw new WorkThreadRefused(
          "after and undo go together: when the question goes ahead by itself, and how that is taken back",
        );
      if (type !== "decide" || own.multi === true || typeof own.recommended !== "number")
        throw new WorkThreadRefused(
          'after: only a question of type "decide" that takes one option, with a recommended one, goes ahead by itself',
        );
      if (undo.trim().length > UNDO_MAX)
        throw new WorkThreadRefused(`undo: one line, at most ${UNDO_MAX} characters`);
      readAfter(after, Date.now());
      ahead.set(id, { after, undo: undo.trim() });
    }
    if (plan === true) {
      if (type !== "decide" || own.multi === true)
        throw new WorkThreadRefused(
          'plan: the plan is a question of type "decide", and takes one option',
        );
      if (after !== undefined)
        throw new WorkThreadRefused(
          "plan: nothing is built without the user's yes, so it does not go ahead by itself: leave after and undo out",
        );
      // Answers go to the chat once all of an ask are there: a yes would stand in the thread, and nobody told of it.
      if (questions.length > 1)
        throw new WorkThreadRefused(
          "plan: it is an ask of its own, so that the answer reaches you at once: ask the other questions in another one",
        );
      planned = id;
      if (own.options === undefined || Array.isArray(own.options))
        own.options = planOptions(own.options ?? []);
    }
    return { options: [], multi: false, ...own };
  });
  return { questions: kept, asked, ahead, plan: planned };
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

/** What the server has beside the threads; a call that needs what is absent is refused, or says less. */
export interface ThreadCallContext {
  readonly relay?: ThreadRelay;
  /**
   * Names the call the same after the server was replaced: the chat's host asks again what the server before could not
   * answer any more, and what that one posted already is not posted twice.
   */
  readonly call?: string;
  readonly etas?: ThreadEtas;
  readonly shared?: SharedThreads;
  readonly types?: QuestionTypes;
  readonly clocks?: QuestionClocks;
  readonly plans?: ThreadPlans;
  readonly agents?: ThreadAgents;
  /**
   * Set for an agent's chat: the threads that are its agent's. It finds no other, and gives no other chat work: that one
   * has the person's whole computer, and the agent only what the person allowed it.
   */
  readonly own?: (thread: WorkThreadSummary) => boolean;
  /** Where the asking chat reads a picture kept in this file; the file itself for a chat that reaches it. */
  readonly pictureFor?: (file: string) => Promise<string>;
  /** A chat's file, beside which lies what was attached to its messages; undefined for a chat that is gone. */
  readonly chatFile?: (chat: ThreadId) => Promise<SessionFilePath | undefined>;
  /** Looks up the user's own words where a chat says they stand. */
  readonly quotes?: Pick<Quotes, "find" | "keep" | "of">;
  /** The chat that takes the feature requests for the app; null: none does. */
  readonly takesRequests?: () => ThreadId | null;
  /** Whether this chat brings that one into a thread, which wakes it: a persistent agent wakes no normal chat by itself. */
  readonly mayWake?: (other: ThreadId) => boolean | Promise<boolean>;
}

/** How much of what a chat asked for it is told again as its thread closes, when it gave no words of the user's. */
const ASKED_FOR = 600;
/** How the entry of a chat begins that joined a request for the same: by it the end knows what that chat had asked for. */
const ASKS_THE_SAME = "Asks for the same:\n\n";

/**
 * What each other chat asked for in a thread, for its close: hours may have gone by, and a chat that was summarised
 * meanwhile no longer knows what of the user's waits for it. The chat that leads the thread asked for nothing.
 */
export async function askedFor(
  store: WorkThreadStore,
  quotes: Pick<Quotes, "of"> | undefined,
  id: WorkThreadId,
): Promise<(to: ThreadId) => string> {
  const theirs = (await quotes?.of(id)) ?? {};
  const { entries = [], summary } = store.read(id) ?? {};
  return (to) => {
    if (summary === undefined || to === summary.owner) return "";
    const wrote = entries.flatMap((entry) =>
      (entry.type === "created" || entry.type === "update") &&
      entry.by.kind === "chat" &&
      entry.by.threadId === to
        ? [{ text: entry.text, quotes: theirs[entry.id] ?? [] }]
        : [],
    );
    const asked = wrote.find((each) => each.quotes.length > 0);
    const joined = wrote.find(({ text }) => text.startsWith(ASKS_THE_SAME));
    const first =
      to === askerOf(entries[0]) ? wrote[0]?.text : joined?.text.slice(ASKS_THE_SAME.length);
    const words =
      asked !== undefined
        ? `You asked for it as the user had said:\n\n${quoteLines(asked.quotes).join("\n")}`
        : first !== undefined
          ? `You had asked for:\n\n${setIn(first.length <= ASKED_FOR ? first : `${first.slice(0, ASKED_FOR)}…`)}`
          : null;
    return words === null
      ? ""
      : `\n\n${words}\n\nIf the user still waits for something from you that needed this, finish it now, or tell them why it cannot be.`;
  };
}

/** What an agent's chat may not say to other chats. */
const OWN_CHAT_ONLY =
  "An agent's chat opens threads for itself only: it hands no work to other chats and shares no thread with them. Say in your thread what you found and what you would have done.";

/** What a persistent agent is told that would bring a normal chat into a thread. */
const AGENTS_ONLY =
  "This chat is a persistent agent and that one is a normal chat: an agent opens threads for other persistent agents, and shares them with those, as a thread wakes a chat the user may have left weeks ago. A normal chat it brings in only once the user has named that chat to it with @, in a message here or in one of its threads, in the last seven days. If that chat opened a thread with this one, write there. Else keep to a thread of your own, and say in it what that chat should know: the user takes it there, or names that chat to you, if they want to.";

/** A step's name that ends in whose it is: ` @me`, ` @<chat id>`. */
const STEP_OF = /\s+@(\S+)$/;

/**
 * Answers a chat's `thread_*` call from Workbench. A thread an agent opens is its chat's; only that chat asks in it, or
 * one it is shared with, so the answers come back to the agent that asked. A subagent only reads. Every entry names the
 * chat.
 */
export async function answerThreadCall(
  store: WorkThreadStore,
  chat: ThreadCallingChat,
  raw: unknown,
  {
    relay,
    call,
    etas,
    shared,
    types,
    clocks,
    plans,
    agents,
    own,
    pictureFor,
    chatFile,
    quotes,
    takesRequests,
    mayWake = () => true,
  }: ThreadCallContext = {},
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
    if (summary === undefined || own?.(summary) === false)
      throw new WorkThreadRefused(`There is no thread ${id}; thread_read lists them.`);
    return summary;
  };
  /** Refuses, before anything is posted, what a thread takes only after the user's yes to its plan (`ThreadPlans`). */
  const notHeld = (summary: WorkThreadSummary, closing?: { readonly by: ThreadId }): void => {
    const why = plans?.heldBack(summary, closing) ?? null;
    if (why !== null) throw new WorkThreadRefused(why);
  };
  /** One of the things this call does (its entry's type, which of several): the same name when it is asked again. */
  const part = (name: string): string | undefined =>
    call === undefined ? undefined : `${call}:${name}`;
  /** The id of the notice that tells a chat of it. */
  const noticeOf = (name: string, to: ThreadId): string | undefined => {
    const told = part(name);
    return told === undefined ? undefined : noticeId(told, to);
  };
  /** Posts an entry; `found`: the user's words to stand under it. */
  const post = async (
    id: WorkThreadId,
    value: unknown,
    which = "",
    found: Found | null = null,
  ): Promise<WorkThreadEntry> => {
    const parsed = WorkThreadPost.safeParse(value);
    if (!parsed.success) throw new WorkThreadRefused(issues(parsed.error));
    const { data } = parsed;
    const asked = part(data.type + which);
    const { entry } = await store.post(thread(id).id, data, by, [], asked, found !== null);
    if (found !== null) await quotes?.keep(id, entry.id, found);
    return entry;
  };
  /** The user's words at the places that `named`, a call's parameters or one piece of them, gives. */
  const quoted = (named: unknown = params): Promise<Found | null> =>
    quotesAsked(quotes, (named as { quotes?: unknown } | null)?.quotes, chat.threadId, own);
  /** Keeps them under the text a thread was opened with. */
  const opensWith = async ({ id }: WorkThreadSummary, found: Found | null): Promise<void> => {
    const first = store.read(id)?.entries[0];
    if (found !== null && first !== undefined) await quotes?.keep(id, first.id, found);
  };
  /** The user's words as a notice has them, under what this chat wrote. */
  const under = (found: Found | null): string =>
    found === null ? "" : `\n\n${quoteLines(found.quotes).join("\n")}`;
  /** A reply's words, then what the thread still needs before anything else (`stillNeeds`). */
  const withNeeds = (text: string, id: WorkThreadId): ToolCallAnswer => {
    const summary = thread(id);
    // Nobody can say when the user will have what they did not say yes to.
    const time = plans?.heldBack(summary) == null ? needsEta(summary, etas) : null;
    return said([text, stillNeeds(summary) ?? time].filter((line) => line !== null).join("\n"));
  };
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
  /** Every chat that works in a thread, the one that leads it first. */
  const chatsOf = (summary: WorkThreadSummary): readonly ThreadId[] =>
    shared?.chatsOf(summary) ?? (summary.owner === null ? [] : [summary.owner]);
  const isShared = (id: WorkThreadId): boolean => (shared?.with(id).length ?? 0) > 0;
  /**
   * What one chat of a shared thread posted reaches the others; a thread one chat opened for another is shared by those
   * two. Never the person's words (the port sends those). A notice that cannot be handed over leaves the post in the
   * thread. `of`: the type of the entry it tells of; `also`: what only one of them is told with it. Answers with the names
   * of those that read it later, as they sleep.
   */
  const relayPost = async (
    id: WorkThreadId,
    of: string,
    what: string,
    also: (to: ThreadId) => string = () => "",
  ): Promise<readonly string[]> => {
    const asleep: string[] = [];
    if (relay === undefined) return asleep;
    const told = part(of);
    if (told !== undefined && store.taken(told)?.told === true) return asleep;
    const summary = thread(id);
    const { title } = summary;
    const { entries = [] } = store.read(id) ?? {};
    const asker = askerOf(entries[0]);
    /** This chat is here by its own request for the same: none of the others that asked brought it in. */
    const joined = entries.some(
      (entry) =>
        entry.type === "update" &&
        entry.by.kind === "chat" &&
        entry.by.threadId === chat.threadId &&
        entry.text.startsWith(ASKS_THE_SAME),
    );
    const all = new Set(chatsOf(summary));
    const [lead = chat.threadId] = all;
    const isIn = all.delete(chat.threadId);
    // A chat that has no part in it is not heard, but for the end that one of them waits for.
    if (!isIn && (of !== "state" || asker === null)) return asleep;
    const self = namedChat(chat.threadId, chat.title);
    for (const to of all) {
      if (joined && NEWS.has(of) && to !== lead && !(await mayWake(to))) continue;
      const role =
        to === asker
          ? `this chat opened for ${lead === chat.threadId ? self : namedChat(lead, await relay.titleOf(lead))}`
          : chat.threadId === asker && to === lead
            ? `${self} opened for this chat`
            : isIn
              ? `${self} shares with this chat`
              : "is this chat's too";
      const text = withAppNotice(
        CHAT_THREAD_NOTICE_SOURCE,
        `Thread ${id} ${titled(title)}, which ${role}: ${what}${also(to)}`,
      );
      const notice = noticeOf(of, to);
      if (!NEWS.has(of)) await relay.tell(to, text, notice).catch(() => undefined);
      else if (await relay.news(to, text, notice).catch(() => false))
        asleep.push(namedChat(to, await relay.titleOf(to)));
    }
    if (told !== undefined && all.size > 0) await store.told(told);
    return asleep;
  };
  /** Shares a thread with another chat, says so in it, and tells that chat; what became of it, in words. */
  const shareWith = async (id: WorkThreadId, other: ThreadId): Promise<string> => {
    if (own !== undefined) throw new WorkThreadRefused(OWN_CHAT_ONLY);
    if (shared === undefined || relay === undefined)
      throw new WorkThreadRefused("share_with: this server shares no threads");
    const summary = thread(id);
    if (!chatsOf(summary).includes(chat.threadId))
      throw new WorkThreadRefused(
        `Thread ${id} is ${ownerIn(summary, chat.threadId)}'s: only a chat that works in a thread shares it.`,
      );
    if (!(await relay.known(other)))
      throw new WorkThreadRefused(
        `There is no chat ${other}; thread_read lists the chats with their ids.`,
      );
    if (!chatsOf(summary).includes(other) && !(await mayWake(other)))
      throw new WorkThreadRefused(AGENTS_ONLY);
    const title = await relay.titleOf(other);
    const asked = part("update:share");
    const again = asked === undefined ? null : store.taken(asked);
    if (!(await shared.share(id, other)) && again === null)
      return `Thread ${id} is ${namedChat(other, title)}'s already.`;
    const text = `Shared with ${title === null ? "another chat" : `the chat “${title}”`}.`;
    await post(id, { type: "update", text }, ":share");
    if (again?.told === true) return `Thread ${id} is shared with ${namedChat(other, title)}.`;
    const lead = chatsOf(summary)[0] ?? chat.threadId;
    const leads = namedChat(lead, lead === chat.threadId ? chat.title : await relay.titleOf(lead));
    const first = store.read(id)?.entries[0];
    const notice = withAppNotice(
      CHAT_THREAD_NOTICE_SOURCE,
      [
        `Thread ${id} ${titled(summary.title)} (${summary.kind}) is shared with this chat by ${namedChat(chat.threadId, chat.title)}${first?.by.kind === "person" ? ". The user opened it with these words" : ""}:`,
        "",
        setIn(first?.type === "created" ? cut(first.text) : summary.title),
        "",
        `${sharedRules(leads)} Read it whole before you begin (thread_read with its id: ${id}).`,
      ].join("\n"),
    );
    // What the user sent with those words lies with the chat that leads.
    const file = await chatFile?.(lead);
    const reached = await relay
      .tell(
        other,
        file === undefined ? notice : withFilePaths(notice, file),
        noticeOf("update:share", other),
      )
      .then(
        async () => {
          if (asked !== undefined) await store.told(asked);
          return null;
        },
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
    return reached === null
      ? `Thread ${id} is shared with ${namedChat(other, title)}, which was told: each of you hears what the other and the user write in it.`
      : `Thread ${id} is shared with ${namedChat(other, title)}, but it could not be told: ${reached}`;
  };
  /** Joins an open request for the same: this chat's words go in it, and it is told when it is there. */
  const joinRequest = async (
    id: WorkThreadId,
    taker: ThreadId,
    text: string,
    theirs: Found | null,
  ): Promise<ToolCallAnswer> => {
    const summary = thread(id);
    // One that went to the chat that took them before is built there.
    const asked =
      (summary.kind === "feature" || summary.kind === "bug") &&
      askerOf(store.read(id)?.entries[0]) !== null;
    if (summary.owner !== taker && !asked)
      return refused(`Thread ${id} asks nothing of the app: leave \`same\` out to open one.`);
    if (summary.state === "closed")
      return refused(
        `Thread ${id} is closed, so the app may have it by now (thread_read, omp-app guide). If it has not, leave \`same\` out to ask for it.`,
      );
    if (
      (shared?.with(id).length ?? 0) >= WORK_THREAD_SHARES_MAX &&
      !chatsOf(summary).includes(chat.threadId)
    )
      return refused(
        `Thread ${id} asks for the same, but as many chats wait for it as can. Leave \`same\` out to open a request of this chat's own, and name thread ${id} in its text, so that it is built once.`,
      );
    await shared?.share(id, chat.threadId);
    await post(id, { type: "update", text: `${ASKS_THE_SAME}${text}` }, ":same", theirs);
    await relayPost(
      id,
      "update:same",
      `it asks for the same:\n\n${setIn(cut(text))}${under(theirs)}`,
    );
    return said(
      `Joined thread ${id} ${titled(summary.title)}, which asks for the same: it stands in this chat's Workbench too, and you are told once it is there. Finish then what the user wanted.`,
    );
  };
  /** Takes a chat off a shared thread, itself among them; the chats that stay and the one that goes hear of it. */
  const unshare = async (id: WorkThreadId, other: ThreadId): Promise<string> => {
    const title = other === chat.threadId ? chat.title : ((await relay?.titleOf(other)) ?? null);
    if (!chatsOf(thread(id)).includes(chat.threadId) || !shared?.with(id).includes(other))
      return `Thread ${id} is not shared with ${namedChat(other, title)}.`;
    const text = `No longer shared with ${title === null ? "another chat" : `the chat “${title}”`}.`;
    await post(id, { type: "update", text }, ":unshare");
    await relayPost(
      id,
      "update:unshare",
      `it took ${namedChat(other, title)} off the thread, which hears no more of it.`,
    );
    await shared.unshare(id, other);
    return `Thread ${id} is no longer shared with ${namedChat(other, title)}.`;
  };
  /** The steps of a shared thread as the agent wrote them: their names, and whose those are that say it. */
  const stepsIn = (
    id: WorkThreadId,
    progress: unknown,
  ): { readonly progress: unknown; readonly whose: Record<string, ThreadId> } => {
    const whose: Record<string, ThreadId> = {};
    const steps = (progress as { steps?: unknown } | undefined)?.steps;
    if (!isShared(id) || !Array.isArray(steps)) return { progress, whose };
    const chats = chatsOf(thread(id));
    const names = steps.map((step: unknown) => {
      const said = typeof step === "string" ? STEP_OF.exec(step) : null;
      if (typeof step !== "string" || said === null) return step;
      const of = chats.find((one) => one === (said[1] === "me" ? chat.threadId : said[1]));
      if (of === undefined) return step;
      const name = step.slice(0, said.index);
      whose[name] = of;
      return name;
    });
    return { progress: { ...(progress as object), steps: names }, whose };
  };
  try {
    switch (tool) {
      case "thread_open": {
        const parsed = OpenParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const {
          tags,
          chat: named,
          eta,
          share_with: sharing,
          agent,
          request = false,
          same,
          ...given
        } = parsed.data;
        // A fault in what the app has is mended without asking. All else it lacks is a feature, whatever the chat called
        // it: it waits for the user's yes as one.
        const isFault = request && given.kind === "bug";
        const opening = request && !isFault ? { ...given, kind: "feature" as const } : given;
        if (own !== undefined) {
          if (agent !== undefined || named !== undefined || sharing !== undefined || request)
            return refused(OWN_CHAT_ONLY);
          if (opening.parent !== undefined) thread(opening.parent);
        }
        if (same !== undefined && !request)
          return refused("`same` names an open request for the app: give it with `request`.");
        const taker = request ? (takesRequests?.() ?? null) : null;
        if (request) {
          if (
            named !== undefined ||
            sharing !== undefined ||
            agent !== undefined ||
            opening.parent !== undefined
          )
            return refused(
              "With `request`, leave `chat`, `share_with`, `agent` and `parent` out: the app knows whose it is.",
            );
          if (taker === chat.threadId)
            return refused(
              "The requests for the app come to this chat: open a thread of its own for this one, without `request`.",
            );
          if (taker === null || !(await relay?.known(taker)))
            return said(
              `Nothing was opened: no chat takes requests for the app here. Tell the user that the app ${isFault ? "has this fault" : "cannot do this yet"}, and what you can do instead.`,
            );
          if (same !== undefined)
            return await joinRequest(same, taker, opening.text, await quoted());
        }
        const forChat = taker ?? named;
        if (agent !== undefined) {
          if (agents === undefined) return refused("This server has no agents.");
          if (forChat !== undefined || sharing !== undefined || opening.parent !== undefined)
            return refused("With `agent`, leave `chat`, `share_with` and `parent` out.");
          const at = etaIn(eta);
          const theirs = await quoted();
          const asked = part("open");
          const job = await agents
            .hand(agent, {
              ...opening,
              by,
              from: namedChat(chat.threadId, chat.title),
              quotes: theirs,
              ...(tags === undefined ? {} : { tags }),
              ...(asked === undefined ? {} : { call: asked }),
            })
            .catch((error: unknown) => {
              throw error instanceof AppFailure ? new WorkThreadRefused(error.message) : error;
            });
          if (job.thread !== null && at !== undefined) await setEta(job.thread, at);
          return said(
            `Gave the agent "${job.agent}" the job "${job.title}" in thread ${job.thread}: a fresh chat of its own does it${job.state === "waiting" ? " as soon as it is its turn" : ""}. Its updates, questions and close reach this chat as notices; post in the thread (thread_update) to add to it.`,
          );
        }
        if (forChat !== undefined && sharing !== undefined)
          return refused(
            "Give `chat` (the thread is that chat's) or `share_with` (it is this chat's, and that chat works in it too), not both.",
          );
        if (sharing === chat.threadId)
          return refused("`share_with` names another chat: leave it out.");
        if (sharing !== undefined && !(await relay?.known(sharing)))
          return refused(
            `There is no chat ${sharing}; thread_read lists the chats with their ids.`,
          );
        if (sharing !== undefined && !(await mayWake(sharing))) return refused(AGENTS_ONLY);
        // As a split is refused: a part of what waits for a yes would be this chat's own thread, which waits for nobody.
        if (opening.parent !== undefined) notHeld(thread(opening.parent));
        const at = etaIn(eta);
        const theirs = await quoted();
        const other = forChat !== undefined && forChat !== chat.threadId ? forChat : null;
        if (forChat !== undefined && other === null)
          return refused("Leave `chat` out to open a thread for this chat.");
        if (other !== null && relay === undefined)
          return refused("This server opens threads for this chat only.");
        if (other !== null && opening.parent !== undefined)
          return refused("A thread for another chat stands on its own: leave `parent` out.");
        if (other !== null && !(await relay?.known(other)))
          return refused(`There is no chat ${other}; thread_read lists the chats with their ids.`);
        if (other !== null && !(await mayWake(other))) return refused(AGENTS_ONLY);
        const owner = other ?? chat.threadId;
        const opened = part("open");
        const summary = await store
          .open({ ...opening, owner }, by, [], opened, theirs !== null)
          .catch((error: unknown) => {
            if (error instanceof z.ZodError) throw new WorkThreadRefused(issues(error));
            throw error;
          });
        await opensWith(summary, theirs);
        const self = namedChat(chat.threadId, chat.title);
        if (tags !== undefined && tags.length > 0)
          await post(summary.id, { type: "tags", tags: [...new Set(tags)] });
        const due = at === undefined ? null : await setEta(summary.id, at);
        if (other === null || relay === undefined)
          return withNeeds(
            [
              `Opened thread ${summary.id} ${titled(summary.title)}. Post to it with its id: ${summary.id}.`,
              due,
              sharing === undefined ? null : await shareWith(summary.id, sharing),
            ]
              .filter((line) => line !== null)
              .join(" "),
            summary.id,
          );
        const held = plans?.needsYes(summary) === true;
        const notice = withAppNotice(
          CHAT_THREAD_NOTICE_SOURCE,
          [
            `Thread ${summary.id} ${titled(summary.title)} (${summary.kind}) was opened for this chat by ${self}${isFault ? ": the app itself has this fault" : request ? " as a feature request: the app itself lacks this" : ""}:`,
            "",
            setIn(opening.text) + under(theirs),
            "",
            held
              ? `It is this chat's thread, and a feature waits for the user's yes: look into it, then post your plan in it as a question to them (thread_ask with plan: true). Before their yes build nothing: the thread takes no steps, commits or close. Post updates in it (thread_update); once they have it, post how it is used, then close it (thread_state): that wakes ${self}, which waits for it. It stands in that chat's Workbench too, which hears of each update and question.`
              : `It is this chat's thread: do the work, post updates and the result in it (thread_update), ask the user there if you need them (thread_ask), and close it when done (thread_state). It stands in the Workbench of ${self} too, which hears of each update, question and close.`,
          ].join("\n"),
        );
        const told = opened !== undefined && store.taken(opened)?.told === true;
        // On the disk before anybody hears of it: a server that ended now would leave it in one Workbench only.
        if (!told) await shared?.share(summary.id, chat.threadId);
        const reached = await (told
          ? Promise.resolve()
          : relay.tell(other, notice, noticeOf("open", other))
        ).then(
          () => null,
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
        if (reached === null && opened !== undefined) await store.told(opened);
        const otherName = namedChat(other, await relay.titleOf(other));
        return said(
          reached === null
            ? `Opened thread ${summary.id} ${titled(summary.title)} for ${otherName}${request ? ", which builds the app" : ""}; it was told${held ? ", and asks the user for their yes to its plan before it builds" : ""}. It stands in the Workbench of both chats; its updates, questions and close reach this chat as notices; post in the thread (thread_update) to add to it.${request ? " Once it is closed, finish what the user wanted." : ""}`
            : `Opened thread ${summary.id} ${titled(summary.title)} for ${otherName}, but it could not be told: ${reached}`,
        );
      }
      case "thread_read": {
        const parsed = ReadParams.safeParse(params ?? {});
        if (!parsed.success) return refused(issues(parsed.error));
        if (parsed.data.id === undefined) {
          const rows = store
            .list()
            .filter(
              (summary) =>
                (parsed.data.state === undefined || summary.state === parsed.data.state) &&
                own?.(summary) !== false,
            );
          const taking = own === undefined ? ((await agents?.list()) ?? []) : [];
          // The chats with threads, latest first: the ids an agent opens a thread for another chat with.
          const chats: string[] = [];
          if (relay !== undefined && own === undefined) {
            const seen = new Set<ThreadId>([chat.threadId]);
            for (const summary of store.list()) {
              if (summary.owner === null || seen.has(summary.owner)) continue;
              seen.add(summary.owner);
              if (!(await mayWake(summary.owner))) continue;
              chats.push(`- ${namedChat(summary.owner, await relay.titleOf(summary.owner))}`);
              if (chats.length === 20) break;
            }
          }
          return said(
            [
              rows.length === 0
                ? "No threads."
                : `${rows.length} thread(s):\n${rows.map((row) => rowOf(row, chat.threadId, shared?.with(row.id))).join("\n")}`,
              ...(chats.length === 0
                ? []
                : [
                    "",
                    "Other chats (thread_open with `chat` opens a thread for one of them):",
                    ...chats,
                  ]),
              ...(taking.length === 0
                ? []
                : [
                    "",
                    "Agents (thread_open with `agent` gives one of them a job):",
                    ...taking.map(
                      ({ id, name, about }) =>
                        `- ${id}${name.toLowerCase() === id ? "" : ` ("${name}")`}${about === "" ? "" : `: ${about}`}`,
                    ),
                  ]),
            ].join("\n"),
          );
        }
        const read = store.read(thread(parsed.data.id).id);
        if (read === null)
          return refused(`There is no thread ${parsed.data.id}; thread_read lists them.`);
        const pictures = new Map<string, string>();
        for (const entry of read.entries) {
          if (entry.type !== "created" && entry.type !== "message") continue;
          for (const { name } of entry.images ?? []) {
            const file = store.imagePath(read.summary.id, name);
            pictures.set(name, (await pictureFor?.(file)) ?? file);
          }
        }
        const theirs = (await quotes?.of(read.summary.id)) ?? {};
        const entries =
          chatFile === undefined
            ? read.entries
            : await byFilePaths(read.entries, store.mainChat(), chatFile, chat.threadId);
        return said(
          [
            rowOf(read.summary, chat.threadId, shared?.with(read.summary.id)).slice(2),
            ...[plans?.heldBack(read.summary) ?? []].flat(),
            ...read.summary.links.map((link) => `link: ${JSON.stringify(link)}`),
            "Each entry begins at the margin with its id, time and author; the words set in under it are that author's.",
            "",
            ...entries.flatMap((entry) => [
              entryLines(
                entry,
                chat.threadId,
                (name) => pictures.get(name) ?? name,
                (ask, question) => {
                  const { id } = read.summary;
                  if (
                    types === undefined ||
                    store.askOf(id, ask)?.answers.has(question.id) === true
                  )
                    return null;
                  const clock = clocks?.of(id, ask, question.id);
                  const waits =
                    clock === undefined
                      ? "waits"
                      : `goes ahead with "${clock.pick}" ${etaWords(clock.at, Date.now())}`;
                  return `${types.of(id, ask, question)}, ${waits}`;
                },
              ),
              ...quoteLines(theirs[entry.id] ?? []),
            ]),
          ].join("\n"),
        );
      }
      case "thread_update": {
        const parsed = UpdateParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const { id, kind, tags, title, eta, share_with: sharing, unshare: leaving } = parsed.data;
        const { text, progress: wanted } = params as { text?: unknown; progress?: unknown };
        const now = thread(id);
        if (wanted !== undefined) notHeld({ ...now, kind: kind ?? now.kind });
        const at = etaIn(eta);
        const theirs = await quoted();
        if (theirs !== null && text === undefined)
          return refused("quotes: they stand under what you write: give `text` too");
        if (wanted !== undefined && text === undefined)
          return refused("progress: say in `text`, in a line, what the step gave");
        // A thread the person opened has no kind yet (`new`): the chat gives it one, alone or with an update.
        if (kind !== undefined && kind !== now.kind) await post(id, { type: "kind", kind });
        const next = tags === undefined ? undefined : [...new Set(tags)];
        if (next !== undefined && JSON.stringify(next) !== JSON.stringify(thread(id).tags ?? []))
          await post(id, { type: "tags", tags: next });
        // A name the person gave stands: a chat names a thread that carries their first words, or renames its own.
        const before = thread(id);
        const keptName = title !== undefined && before.named === "person" && title !== before.title;
        if (title !== undefined && !keptName && title !== before.title) {
          await post(id, { type: "title", title });
          // With words of its own the update's notice has the new name already.
          if (isShared(id) && text === undefined)
            await relayPost(id, "title", "it gave the thread that name.");
        }
        const sharedWith = sharing === undefined ? null : await shareWith(id, sharing);
        const { progress, whose } = stepsIn(id, wanted);
        const lines = [
          kind === undefined ? null : `Thread ${id} is a ${kind} now.`,
          title === undefined
            ? null
            : keptName
              ? `Thread ${id} keeps the name the user gave it, ${titled(before.title)}.`
              : `Thread ${id} is named ${titled(title)} now.`,
          next === undefined
            ? null
            : next.length === 0
              ? `Thread ${id} has no tags now.`
              : `Thread ${id} is tagged ${next.join(", ")}.`,
          at === undefined ? null : await setEta(thread(id).id, at),
          sharedWith,
          leaving === undefined ? null : await unshare(id, leaving),
        ].filter((line) => line !== null);
        if (lines.length > 0 && text === undefined && progress === undefined)
          return withNeeds(lines.join(" "), id);
        const update = { type: "update", text, ...(progress === undefined ? {} : { progress }) };
        const entry = await post(id, update, "", theirs);
        await shared?.setSteps(id, whose);
        const steps = isShared(id) && entry.type === "update" ? entry.progress : undefined;
        const how = steps === undefined ? "" : ` (${steps.done} of ${steps.total} steps done)`;
        const asleep =
          typeof text === "string" && text.trim() !== ""
            ? await relayPost(
                id,
                "update",
                `it posted an update${how}:\n\n${setIn(cut(text))}${under(theirs)}`,
              )
            : [];
        // It may have asked the other chat for something in it.
        const later = asleep.map(
          (each) =>
            `${each[0]?.toUpperCase()}${each.slice(1)} sleeps and reads it with its next turn: what you need from it before that is a question of its own for it (thread_open with chat).`,
        );
        return withNeeds([`Posted ${entry.id} to thread ${id}.`, ...lines, ...later].join(" "), id);
      }
      case "thread_ask": {
        const parsed = IdParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const summary = thread(parsed.data.id);
        if (!chatsOf(summary).includes(chat.threadId)) {
          return refused(
            `Thread ${summary.id} is ${ownerIn(summary, chat.threadId)}'s: only the chat that owns a thread, or shares it, asks in it, so the answers come back to it.`,
          );
        }
        // A closed thread waits on nobody: the question stood there unseen, and its chat believed it asked.
        const before = part("question");
        if (summary.state === "closed" && (before === undefined || store.taken(before) === null))
          return refused(
            `Thread ${summary.id} is closed, and the user is not asked what stands in a closed thread. If there is work on it again, reopen it first (thread_state open); else ask in the thread of the work the question is about.`,
          );
        const { questions, asked, ahead, plan } = askedIn(params);
        if (ahead.size > 0 && clocks === undefined)
          throw new WorkThreadRefused("after: this server keeps no times for questions");
        const theirs = await quoted();
        const entry = await post(summary.id, { type: "question", questions }, "", theirs);
        await types?.said(summary.id, entry.id, asked);
        if (plan !== null) {
          await plans?.said(summary.id, entry.id, plan);
          // It takes the place of one that still waits: a yes to that one would let nothing go on.
          for (const { ask, question } of store.unansweredOf(summary.id)) {
            if (ask === entry.id || plans?.isPlan(summary.id, ask, question.id) !== true) continue;
            const note = `${WORK_THREAD_WITHDRAWN} a newer plan takes its place.`;
            const answer = { picked: [], note, skipped: true };
            await post(summary.id, { type: "answer", ask, questionId: question.id, answer }, ask);
            await post(summary.id, { type: "sent", ask, questionIds: [question.id] }, ask);
          }
        }
        const goes = (entry.type === "question" ? entry.questions : []).flatMap(
          ({ id, options, recommended }) => {
            const { after, undo } = ahead.get(id) ?? {};
            const pick = options[recommended ?? -1]?.label;
            if (after === undefined || undo === undefined || pick === undefined) return [];
            const at = readAfter(after, entry.at);
            return [{ thread: summary.id, ask: entry.id, question: id, at, pick, undo }];
          },
        );
        await clocks?.set(goes);
        await relayPost(
          summary.id,
          "question",
          `${plan === null ? `it asks the user (ask ${entry.id}); the thread waits on their answer.` : `it asks the user for their yes to its plan (ask ${entry.id}); nothing is built before that.`}${under(theirs)}`,
        );
        return withNeeds(
          [
            `Asked in thread ${summary.id} (ask ${entry.id}). The user answers when they have time; the answers reach this chat as a notice from the thread, and that to a question they put off, or have to do something for first, later by itself. Keep working on what does not depend on them, and do not ask again.`,
            ...(plan === null
              ? []
              : ["It is your plan: build nothing of it before their yes, which reaches you so."]),
            ...goes.map(
              ({ question, at, pick }) =>
                `${question} goes ahead with "${pick}" ${etaWords(at, Date.now())}, unless the user answers it, puts it away or has it wait for them. You are told then: do nothing of it before.`,
            ),
          ].join("\n"),
          summary.id,
        );
      }
      case "thread_state": {
        const parsed = StateParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const before = thread(parsed.data.id);
        const was = before.state;
        if (parsed.data.state === "closed" && was !== "closed")
          notHeld(before, { by: chat.threadId });
        const set = part("state");
        const again = set !== undefined && store.taken(set) !== null;
        await post(parsed.data.id, { type: "state", state: parsed.data.state });
        const who = chatsOf(before).includes(chat.threadId)
          ? "it"
          : namedChat(chat.threadId, chat.title);
        if (was !== parsed.data.state || again)
          await relayPost(
            parsed.data.id,
            "state",
            parsed.data.state === "closed"
              ? `${who} closed the thread (thread_read with its id has the whole timeline).`
              : `${who} opened the thread again.`,
            parsed.data.state === "closed"
              ? await askedFor(store, quotes, parsed.data.id)
              : undefined,
          );
        return said(`Thread ${parsed.data.id} is ${parsed.data.state} now.`);
      }
      case "thread_resolve": {
        const parsed = ResolveParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const { id, text, withdraw } = parsed.data;
        const summary = thread(id);
        if (!chatsOf(summary).includes(chat.threadId)) {
          return refused(
            `Thread ${summary.id} is ${ownerIn(summary, chat.threadId)}'s: only the chat that asked resolves its questions.`,
          );
        }
        // In a shared thread the other chat's asks are left alone, unless one is named.
        const asked = (by: WorkThreadAuthor): boolean =>
          !isShared(id) || (by.kind === "chat" && by.threadId === chat.threadId);
        const askIds =
          parsed.data.ask === undefined
            ? (store.read(id)?.entries ?? []).flatMap((entry) =>
                entry.type === "question" && asked(entry.by) ? [entry.id] : [],
              )
            : [parsed.data.ask];
        const theirs = await quoted();
        if (withdraw !== true)
          for (const askId of askIds) {
            const ask = store.askOf(id, askId);
            const plan = ask?.questions.find((question) => plans?.isPlan(id, askId, question.id));
            if (plan === undefined || ask?.answers.has(plan.id) === true) continue;
            const asked = store.read(id)?.entries.find((entry) => entry.id === askId)?.at ?? 0;
            // The yes is the user's own to give: what they said before the plan stood there is none.
            if (theirs?.quotes.some((quote) => (quote.at ?? 0) >= asked) !== true)
              return refused(
                `${goingOn(plan.id)} of ask ${askId} is the plan, which only the user says yes to: name with \`quotes\` where they answered it since you posted it, or let them answer in the thread.`,
              );
          }
        const resolved: string[] = [];
        const given: string[] = [];
        for (const askId of askIds) {
          const ask = store.askOf(id, askId);
          if (ask === null) return refused(`There is no ask ${askId} in thread ${id}.`);
          const open = ask.questions.filter((question) => !ask.sent.has(question.id));
          if (open.length === 0) continue;
          for (const question of open) {
            // By now: one can be answered while those before it are settled here.
            const held = store.askOf(id, askId)?.answers.get(question.id);
            if (held !== undefined) {
              // What the person answered in the thread stands; it was only not sent yet.
              const words = [...held.picked, held.typed, held.note].filter(
                (each) => each !== undefined,
              );
              given.push(
                `- ${goingOn(question.id)} of ask ${askId}: ${held.skipped ? "skipped" : goingOn(words.join("; "))}`,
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
              theirs,
            );
            resolved.push(`${goingOn(question.id)} of ask ${askId}`);
          }
          await post(
            id,
            { type: "sent", ask: askId, questionIds: open.map((one) => one.id) },
            askId,
          );
        }
        if (resolved.length === 0 && given.length === 0)
          return said(`Thread ${id} has no questions still open.`);
        // What the user said of the other chat's question is the other chat's to know.
        if (isShared(id))
          await relayPost(
            id,
            `sent${askIds.at(-1)}`,
            `it ${withdraw === true ? "withdrew" : "settled"} ${[...resolved, ...given.map((line) => line.slice(2))].join(", ")}: ${goingOn(cut(text))}${under(theirs)}`,
          );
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
        if (value.kind === "commit" || value.kind === "release") notHeld(thread(parsed.data.id));
        await post(parsed.data.id, { type: "link", link: value });
        return withNeeds(`Linked to thread ${parsed.data.id}.`, parsed.data.id);
      }
      case "thread_split": {
        const parsed = SplitParams.safeParse(params);
        if (!parsed.success) return refused(issues(parsed.error));
        const from = thread(parsed.data.id);
        // Its pieces are this chat's own threads, which wait for nobody.
        notHeld(from);
        // One level: a sub-thread's pieces go under its own parent.
        const parent = from.parent ?? from.id;
        // All of them before the first is opened: a place that is not there refuses the whole split.
        const theirs = await Promise.all(
          (params as { readonly pieces: readonly unknown[] }).pieces.map(quoted),
        );
        const opened: WorkThreadSummary[] = [];
        for (const [at, piece] of parsed.data.pieces.entries()) {
          const found = theirs[at] ?? null;
          const opening = { ...piece, owner: chat.threadId, parent };
          const one = await store.open(opening, by, [], part(`open${at}`), found !== null);
          await opensWith(one, found);
          opened.push(one);
        }
        // The parent's note is read by the person: titles only. The chat gets the ids to post in each.
        const titles = opened.map((one) => `- ${one.title}`).join("\n");
        await post(parent, { type: "update", text: `Split into sub-threads:\n${titles}` });
        const lines = opened.map((one) => `- ${one.id} ${titled(one.title)}`).join("\n");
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
