import type { FolderPath, WorkThreadImage, WorkThreadImageUpload } from "@omp-app/contracts";
import {
  AppFailure,
  asSentence,
  chatsNamedIn,
  firstLetters,
  GLANCE_READS,
  READING_A_CHAT,
  RECENT_CLOSED_MS,
  type StreamKey,
  streamKey,
  type ThreadId,
  WAITING_WORDS_MAX,
  type WaitingQuestion,
  type WaitingQuestions,
  WORK_THREAD_WENT_AHEAD,
  type WorkThreadAnswer,
  type WorkThreadAuthor,
  type WorkThreadEntry,
  type WorkThreadGlance,
  WorkThreadHook,
  WorkThreadId,
  type WorkThreadKind,
  type WorkThreadList,
  type WorkThreadQuestion,
  type WorkThreadQuestionType,
  type WorkThreadQuotes,
  type WorkThreadSortedKind,
  type WorkThreadState,
  type WorkThreadSummary,
  WorkThreadsPort,
  type WorkThreadTarget,
  withAppNotice,
  withThreadNames,
} from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import type { Quotes } from "../../authority/quotes";
import { withFilePaths } from "../../chat-program/sent-files";
import type { PortHandlerContext, PortRegistration } from "../../registry/ports";
import {
  askedFor,
  CHAT_THREAD_NOTICE_SOURCE,
  namedChat,
  sharedRules,
  stillNeeds,
} from "../../threads/agent";
import { readEta, type ThreadEtas } from "../../threads/etas";
import { nextAfter, type ThreadPlans } from "../../threads/plans";
import type { PutAway } from "../../threads/put-away";
import type { QuestionClock, QuestionClocks } from "../../threads/question-clocks";
import type { QuestionTypes } from "../../threads/question-types";
import { type LastActiveOf, LOOK_EVERY_MS, setAsideNow } from "../../threads/set-aside";
import type { SharedThreads } from "../../threads/shared";
import { WorkThreadRefused, type WorkThreadStore } from "../../threads/store";
import { goingOn, noticeId, setIn, titled, unvouched } from "../../threads/words";
import { REMEMBERED_SENDS } from "./taken-sends";
import type { NoticeExtras } from "./tasks";

/** Where a thread's notices come from in a chat. */
export const THREAD_NOTICE_SOURCE = "thread";

export interface WorkThreadsContext {
  readonly store: WorkThreadStore;
  /**
   * Hands a notice to a chat (`TaskQueue.tell`): kept on disk once this returns, and told at once, also while a turn runs,
   * else once the chat can take it. `onFailed` hears when it never can.
   */
  readonly tell: (threadId: ThreadId, text: string, extras: NoticeExtras) => Promise<void>;
  /** Starts a chat in a folder with a notice; answers its id, null when it starts later. */
  readonly start: (
    folder: FolderPath,
    text: string,
    images: readonly ChatHostImage[],
  ) => Promise<ThreadId | null>;
  /** Publishes an event into the replay hub. */
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
  readonly now?: () => number;
  /** A chat's name as the chat list shows it; null before omp named it. */
  readonly titleOf?: (threadId: ThreadId) => Promise<string | null>;
  /** A chat's folder (its session's working folder), where its threads' file links start; null when not known. */
  readonly folderOf?: (threadId: ThreadId) => Promise<FolderPath | null>;
  /** Whose chat it is; undefined for omp's. */
  readonly harnessOf?: (threadId: ThreadId) => Promise<string | undefined>;
  /** When a chat last did something: a thread's questions are set aside once it is long ago (`setAsideNow`). */
  readonly lastActiveOf?: LastActiveOf;
  /** The times the threads' chats gave (`eta`). */
  readonly etas?: ThreadEtas;
  /** The questions the person put away until a time. */
  readonly away?: PutAway;
  /** What each question needs of the person. */
  readonly types?: QuestionTypes;
  /** The questions that go ahead by themselves. */
  readonly clocks?: QuestionClocks;
  /** The features that wait for the person's yes, and which question is their plan. */
  readonly plans?: ThreadPlans;
  /** Which chats share which threads. */
  readonly shared?: SharedThreads;
  /** Whether a chat sleeps: news of its threads waits for its next turn, and does not begin one. */
  readonly sleeps?: (chat: ThreadId) => boolean;
  /** Whether a thread is an agent's job whose chat has not started: it reads what is written there as it starts. */
  readonly waitsForChat?: (thread: WorkThreadId) => boolean;
  /** A chat's file, beside which lies what was attached to its messages; undefined for a chat that is gone. */
  readonly chatFile?: (chat: ThreadId) => Promise<string | undefined>;
  /** Where a chat reads a picture kept in this file: an agent's chat does not reach the threads' own folder. */
  readonly pictureFor?: (chat: ThreadId, file: string) => Promise<string>;
  /** Which of what is posted here is the user's own word (`authority/said.ts`): what came over one of their devices. */
  readonly said?: {
    readonly posted: (thread: WorkThreadId, entry: WorkThreadEntry, connectionId: string) => void;
    readonly holds: (thread: WorkThreadId, entry: WorkThreadEntry) => Promise<boolean>;
  };
  /** The user's own words under what chats post. */
  readonly quotes?: Pick<Quotes, "of">;
}

type Caller = Pick<PortHandlerContext, "connectionId">;

/** A message's images: where their files are kept, and themselves. */
interface SentImages {
  readonly paths: readonly string[];
  readonly inline: readonly ChatHostImage[];
}

/** How the calls begin under which closes are kept (`WorkThreadStore.taken`). */
const ENDS = "end:";

/** A page's change is the person's. */
const PERSON: WorkThreadAuthor = { kind: "person" };
/** What the app itself writes (whose chat took a thread). */
const APP: WorkThreadAuthor = { kind: "app" };
/**
 * About how much one `readOpen` answer carries, raw (~15 KB compressed, under a second on a cross-border link): one big
 * answer (21 threads, 136 KB compressed) held a chat's own window reads behind it for 16-20 s.
 */
const READ_OPEN_PIECE = 48 * 1024;

/** A text its chat posted this soon after a question belongs to it, as the apps read it (`readingOrder`). */
const TOGETHER_MS = 5_000;
/** And the one before it, when it is no older than this: written in the same go. */
const SAME_GO_MS = 60_000;
/** For how long after an answer a server that starts tells of it, when the one before had not. */
const TOLD_LATE_MS = 86_400_000;

/** What a question's chat wrote in the thread together with it; undefined for nothing. */
function wordsBeside(entries: readonly WorkThreadEntry[], at: number): string | undefined {
  const asked = entries[at]?.at ?? 0;
  const wrote = (entry: WorkThreadEntry | undefined, within: number): string | undefined =>
    (entry?.type === "update" || entry?.type === "message" || entry?.type === "created") &&
    entry.by.kind === "chat" &&
    entry.text.trim() !== "" &&
    Math.abs(entry.at - asked) <= within
      ? entry.text.trim()
      : undefined;
  const words = wrote(entries[at + 1], TOGETHER_MS) ?? wrote(entries[at - 1], SAME_GO_MS);
  return words === undefined || words.length <= WAITING_WORDS_MAX
    ? words
    : `${firstLetters(words, WAITING_WORDS_MAX - 1)}…`;
}

/** How many of a thread's entries a page holds that says it holds `have`: a thread only grows, unless it was put back. */
const heldOf = (entries: readonly WorkThreadEntry[], have: number): number =>
  have <= entries.length ? have : 0;

/** How long a chat's name, read for the list, serves before it is read again (in the background, the old one serving). */
export const CHAT_TITLE_KEPT_MS = 60_000;

/** A change a thread cannot take reaches the page as its own words, not as a server fault. */
async function refusedAsArgs<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof WorkThreadRefused) {
      throw new AppFailure({ code: "invalid_args", message: error.message, retryable: false });
    }
    throw error;
  }
}

/** The thread as a notice names it: its id (what the chat's tools take) and its title. */
const named = (summary: Pick<WorkThreadSummary, "id" | "title">): string =>
  `Thread ${summary.id} ${titled(summary.title)}`;

/**
 * The images a notice carries, as the chat reads them: they come with the notice when it reaches the chat at once; their
 * files stay beside the thread, for the chat's own `read` later (or when the notice waited for a free chat).
 */
function imagesLine(paths: readonly string[]): string[] {
  if (paths.length === 0) return [];
  const count = paths.length === 1 ? "an image" : `${paths.length} images`;
  return [
    "",
    `The person sent ${count} with it, kept at (open with your read tool when you need ${paths.length === 1 ? "it" : "them"}): ${paths.join(", ")}`,
  ];
}

/** Which other chats the person's words name (`chat-mentions.ts`), and what the agent that reads them can do with one. */
function namedLine(text: string): string[] {
  const named = chatsNamedIn(text).map(({ chat, name }) => `@${name} is the chat ${chat}`);
  if (named.length === 0) return [];
  return [
    "",
    `${named.join("; ")}, of the person's too. ${READING_A_CHAT} What these words want from one, or want it to know, you hand to its agent: thread_open with \`chat\` and its id, or share this thread with it (thread_update with \`share_with\`). A chat only referred to is told nothing.`,
  ];
}

/** The notice that hands a thread the person opened to its chat; `theirs`: it came over one of their devices. */
export function openedNotice(
  summary: WorkThreadSummary,
  kind: WorkThreadKind,
  text: string,
  images: readonly string[] = [],
  theirs = true,
): string {
  // Opened with its title only (the message box, or the form without details): the title is what the person asks.
  const asked = theirs ? (text === "" ? [] : ["", text]) : ["", unvouched(text)];
  return [
    `${named(summary)} (${kind === "new" ? "no kind yet" : kind}), opened by the person for this chat${text === "" ? "; the title is the whole message" : ":"}`,
    ...asked,
    ...imagesLine(images),
    ...namedLine(text),
    "",
    // What it needs first: a kind (opened as `new`) and a name (titled with the start of the message).
    ...(stillNeeds(summary) === null ? [] : [stillNeeds(summary) as string, ""]),
    `Reply in the thread, not in this chat: your answer, updates and questions go there (thread_update, thread_ask; its id: ${summary.id}); once it is answered or done, close it (thread_state closed). In this chat, one line at most, naming the thread.`,
  ].join("\n");
}

/** The notice for what the person wrote (or the images they sent) in a thread; `theirs`: over one of their devices. */
export function messageNotice(
  summary: WorkThreadSummary,
  text: string,
  images: readonly string[] = [],
  theirs = true,
): string {
  const words = theirs ? text : unvouched(text);
  return [
    `${named(summary)}: the person wrote:`,
    ...(words === "" ? [] : ["", words]),
    ...imagesLine(images),
    ...namedLine(text),
    "",
    `Reply in the thread, not in this chat (thread_update; its id: ${summary.id}). In this chat, one line at most, naming the thread.`,
  ].join("\n");
}

/**
 * The notice for a thread handed to this chat from another, or from none. Its words are not in it: a notice of the
 * person's is binding, and they may be another chat's.
 */
export function handedNotice(summary: WorkThreadSummary): string {
  return `${named(summary)} (${summary.kind}, ${summary.state.replace("_", " ")}) is now this chat's.\n\nRead it before you take it up (its id: ${summary.id}).`;
}

/**
 * What a chat is told that the person has work in another chat's thread from now on; `lead` names that chat, and `first`
 * is what the person wrote as they opened it (none when a chat opened it).
 */
export function sharedNotice(summary: WorkThreadSummary, first: string, lead: string): string {
  return [
    `${named(summary)} (${summary.kind === "new" ? "no kind yet" : summary.kind}), ${lead}'s, is shared with this chat by the person${first === "" ? "." : ", who opened it with these words:"}`,
    ...(first === "" ? [] : ["", first]),
    "",
    `${sharedRules(lead)} Read it whole before you begin (thread_read with its id: ${summary.id}).`,
  ].join("\n");
}

/** What a chat is told when the person closes or reopens one of its threads by hand. */
export function stateNotice(summary: WorkThreadSummary): string {
  return summary.state === "closed"
    ? `${named(summary)}: the person closed it. Stop work on it; it needs nothing more from this chat unless they reopen it.`
    : `${named(summary)}: the person reopened it. Read it (its id: ${summary.id}) and take it up again.`;
}

/** What a chat is told when the person gives one of its threads a kind by hand. */
export function kindNotice(summary: WorkThreadSummary): string {
  return `${named(summary)}: the person made it a ${summary.kind}. Keep that kind; do not change it.`;
}

/** What a chat is told when the person renames one of its threads. */
export function titleNotice(summary: WorkThreadSummary): string {
  return `Thread ${summary.id}: the person renamed it ${titled(summary.title)}. Keep that name; do not rename it.`;
}

/** An answer's lines: the one choice alone, else each as a list item, then the written answer and the note. */
function answerLines(answer: WorkThreadAnswer): string[] {
  const lines: string[] = [];
  // A choice's words are the chat's that asked, which may be another than the one that reads them.
  if (answer.picked.length === 1 && answer.typed === undefined)
    lines.push(goingOn(answer.picked[0] ?? ""));
  else for (const label of answer.picked) lines.push(`- ${goingOn(label)}`);
  if (answer.typed !== undefined && answer.typed.trim() !== "") lines.push(answer.typed.trim());
  if (answer.note !== undefined && answer.note.trim() !== "")
    lines.push(`Note: ${answer.note.trim()}`);
  return lines;
}

/**
 * The notice for answers sent together, in the order asked; a skipped question is not in it (a skip gets no answer),
 * and answers that are all skips send nothing (null). `asker` names the chat that asked, for another that shares the
 * thread. `theirs`: they were sent over one of the person's devices.
 */
export function answersNotice(
  summary: WorkThreadSummary,
  questions: readonly WorkThreadQuestion[],
  answers: ReadonlyMap<string, WorkThreadAnswer>,
  asker?: string,
  theirs = true,
): string | null {
  const given = questions.filter((question) => {
    const answer = answers.get(question.id);
    return answer !== undefined && !answer.skipped;
  });
  if (given.length === 0) return null;
  const parts = given.map((question) =>
    [
      `${titled(question.header ?? question.question)} (${goingOn(question.id)}):`,
      ...answerLines(answers.get(question.id) as WorkThreadAnswer),
    ].join("\n"),
  );
  const heading = given.length === 1 ? "answer to your question" : "answers to your questions";
  const to =
    asker === undefined ? heading : `${heading.split(" ")[0]} to ${asker}, which goes on with it`;
  const said = parts.join("\n\n");
  return [`${named(summary)}: the person's ${to}:`, "", theirs ? said : unvouched(said)].join("\n");
}

/**
 * Workbench's port (`A0.threads`): the threads, the person's side of them, and `changed` to every device after each
 * change. What the person writes and answers goes to the thread's chat (its owner, else the main chat) as a notice.
 */
/**
 * The iPhone's widget and watch (`GlanceKit`'s hello). Builds up to 2258 read the whole list and up to 8 whole timelines
 * at each refresh, uncompressed: 134 of the 172 MB the owner's phone downloaded in a day and a half (2026-12-22), beside
 * the app on the same slow link. They show the first rows' words and the questions not answered yet, and get just those.
 */
export const GLANCE_CLIENT = "omp-app-ios-native";
/** The rows it shows at most (`Glance.threadsMax`), and the start of each one's last words (`Glance.build`). */
const GLANCE_ROWS = 12;
const GLANCE_WORDS = 200;

/** The open threads as the widget shows them: the first rows with their words, the others only to be counted. */
export function glanceList(list: WorkThreadList): WorkThreadList {
  const open = list.threads.filter((summary) => summary.state === "open");
  // Its own order: what waits on the person first, then the newest activity.
  const rows = new Set(
    [...open]
      .sort(
        (a, b) => Number(b.unanswered > 0) - Number(a.unanswered > 0) || b.updatedAt - a.updatedAt,
      )
      .slice(0, GLANCE_ROWS),
  );
  const owners = new Set([list.mainChat, ...[...rows].map((summary) => summary.owner)]);
  return {
    threads: open.map((summary) => {
      const { id, kind, state, createdAt, updatedAt, unanswered, entries, progress, last } =
        summary;
      const counted = { id, kind, state, createdAt, updatedAt, unanswered, entries, links: [] };
      if (!rows.has(summary))
        return {
          ...counted,
          title: "…",
          owner: null,
          createdBy: { kind: "app" },
          progress: null,
          last: null,
        };
      return {
        ...counted,
        title: summary.title,
        owner: summary.owner,
        createdBy: summary.createdBy,
        progress: progress === null ? null : { done: progress.done, total: progress.total },
        last: last === null ? null : { ...last, text: firstLetters(last.text, GLANCE_WORDS) },
      };
    }),
    mainChat: list.mainChat,
    ...(list.chats === undefined
      ? {}
      : { chats: list.chats.filter((chat) => owners.has(chat.threadId)) }),
  };
}

/**
 * A timeline's asks with a question not answered yet, those questions alone and without what the widget cannot show.
 * `toDo`: the person has to do something before they can answer it, which the widget does not ask.
 */
export function glanceEntries(
  entries: readonly WorkThreadEntry[],
  toDo: (ask: string, question: WorkThreadQuestion) => boolean = () => false,
): WorkThreadEntry[] {
  const sent = new Set(
    entries.flatMap((entry) =>
      entry.type === "sent" ? entry.questionIds.map((id) => `${entry.ask}/${id}`) : [],
    ),
  );
  return entries.flatMap((entry) => {
    if (entry.type !== "question") return [];
    const questions = entry.questions
      .filter((question) => !sent.has(`${entry.id}/${question.id}`) && !toDo(entry.id, question))
      .map(({ context: _why, options, ...question }) => ({
        ...question,
        options: options.map(({ label }) => ({ label })),
      }));
    return questions.length === 0 ? [] : [{ ...entry, questions }];
  });
}

/**
 * A `closed: "recent"` list: open threads, closed ones active within `RECENT_CLOSED_MS`, and closed ones next to an
 * open one (its sub-thread, counted under it, or its parent); every other closed thread only by id, by owning chat.
 */
export function recentOf(
  threads: readonly WorkThreadSummary[],
  at: number,
): { threads: WorkThreadSummary[]; left: NonNullable<WorkThreadList["left"]> } {
  const open = threads.filter((thread) => thread.state !== "closed");
  const openIds = new Set(open.map((thread) => thread.id));
  const openParents = new Set(open.flatMap((thread) => (thread.parent ? [thread.parent] : [])));
  const kept: WorkThreadSummary[] = [];
  const left = new Map<ThreadId | null, WorkThreadId[]>();
  for (const thread of threads) {
    if (
      thread.state !== "closed" ||
      at - thread.updatedAt < RECENT_CLOSED_MS ||
      (thread.parent !== undefined && thread.parent !== null && openIds.has(thread.parent)) ||
      openParents.has(thread.id)
    ) {
      kept.push(thread);
      continue;
    }
    left.set(thread.owner, [...(left.get(thread.owner) ?? []), thread.id]);
  }
  return { threads: kept, left: [...left].map(([owner, ids]) => ({ owner, ids })) };
}

export function createWorkThreadsRuntime(context: WorkThreadsContext): {
  readonly registration: PortRegistration;
  readonly stop: () => void;
  /** Tells every device to read the list again (the day's briefing is written). */
  readonly refreshed: () => void;
  /**
   * A job's word to a thread when it ends (`omp-app thread`, the server's `/threads/hook`): ticks the step it finished,
   * posts its words, closes the thread; written as the app. Refuses (with why) a thread or step it does not know.
   */
  readonly hook: (args: unknown) => Promise<WorkThreadSummary>;
  /** The threads whose questions are set aside now (`setAsideNow`). */
  readonly setAside: () => Promise<ReadonlySet<WorkThreadId>>;
  /** Questions of these threads that were put away wait again: every app hears of it. */
  readonly cameBack: (threads: readonly WorkThreadId[]) => void;
  /** A question's time is over: the option its chat recommended is its answer, and the thread's chats go on with it. */
  readonly goAhead: (clock: QuestionClock) => Promise<void>;
  /** An answered question closed by itself: the chat that asked and sleeps is woken, as the answer did not wake it. */
  readonly closedByItself: (thread: WorkThreadId) => Promise<void>;
  /** At a start: the answers and the closes that the server before had taken and not told of. */
  readonly tellUntold: () => Promise<void>;
  /** The open threads a chat works in: its own, and those another shares with it. */
  readonly openIn: (chat: ThreadId) => readonly WorkThreadSummary[];
  /**
   * Puts a chat into the place of another in one of these, as the person went on with that one in it (`go-on/`): the
   * others of the thread are told here, the new one by its first message.
   */
  readonly goOver: (id: WorkThreadId, from: ThreadId, to: ThreadId) => Promise<void>;
} {
  const now = context.now ?? Date.now;
  const changed = streamKey(WorkThreadsPort.name, "changed");
  const { store, away, shared, types } = context;
  // For pages that keep the list (`since`): every change is counted, and each thread keeps the count of its last one. A
  // stamp names this run of the server, so one of an earlier run asks for the whole list.
  const run = crypto.randomUUID().slice(0, 8);
  let changes = 0;
  let briefingAt = 0;
  const changedAt = new Map<WorkThreadId, number>();
  let aside: Set<WorkThreadId> = new Set();
  const titles = { get: (id: string) => store.titleOf(id) };
  /**
   * A thread as the apps get it: one whose questions are set aside has none that waits, and a question the person put
   * away does not wait before its time. Its count says it, as a field of its own would make every app from before refuse
   * the whole list. Its last words name other threads by their names, as their texts do in the apps.
   */
  const shown = (summary: WorkThreadSummary): WorkThreadSummary => {
    const waiting = aside.has(summary.id) ? 0 : (away?.waitingIn(summary) ?? summary.unanswered);
    const { last } = summary;
    const text = last === null ? "" : withThreadNames(last.text, titles);
    return waiting === summary.unanswered && text === (last?.text ?? "")
      ? summary
      : { ...summary, unanswered: waiting, last: last === null ? null : { ...last, text } };
  };
  const toDo =
    (id: WorkThreadId) =>
    (ask: string, question: WorkThreadQuestion): boolean =>
      types?.of(id, ask, question) === "do";
  /** The list as the widget gets it: it counts the questions it can ask, not what the person has to do themselves. */
  const glanced = (list: WorkThreadList): WorkThreadList =>
    glanceList({
      ...list,
      threads: list.threads.map((summary) => {
        if (types === undefined || summary.unanswered === 0) return summary;
        const doing = types.waiting(summary.id).filter(({ type }) => type === "do").length;
        return { ...summary, unanswered: Math.max(0, summary.unanswered - doing) };
      }),
    });
  const tell = (summary: WorkThreadSummary, entry?: WorkThreadEntry, quoted = false): void => {
    changes += 1;
    changedAt.set(summary.id, changes);
    context.publish(changed, {
      id: summary.id,
      at: now(),
      summary: shown(summary),
      // Without it a page reads the thread, and what stands under the entry with it.
      ...(entry === undefined || quoted ? {} : { entry }),
    });
  };
  /** What a call gives back: the thread as the apps get it. */
  const forApps = (work: () => Promise<WorkThreadSummary>): Promise<WorkThreadSummary> =>
    refusedAsArgs(async () => shown(await work()));
  const unsubscribe = store.subscribe((summary, entry, quoted) => {
    // Something was written there: its questions wait again.
    if (entry !== undefined) aside.delete(summary.id);
    tell(summary, entry, quoted);
  });
  /** Which questions are set aside, looked at again; every app hears of a thread that goes aside or comes back. */
  const lookAside = async (): Promise<void> => {
    if (context.lastActiveOf === undefined) return;
    const before = aside;
    aside = await setAsideNow(store, context.lastActiveOf, now, away, shared);
    for (const summary of store.list())
      if (before.has(summary.id) !== aside.has(summary.id)) tell(summary);
  };
  const lookedAside = lookAside();
  const looking = setInterval(() => void lookAside(), LOOK_EVERY_MS);
  const stop = (): void => {
    clearInterval(looking);
    unsubscribe();
  };

  /** A thread as the store has it: what goes to an app of it passes `shown` once. */
  const found = (id: unknown): WorkThreadSummary => {
    const summary = store.read(WorkThreadId.parse(id))?.summary;
    if (summary === undefined) {
      throw new AppFailure({
        code: "not_found",
        message: `There is no thread ${String(id)}.`,
        retryable: false,
      });
    }
    return summary;
  };
  /** The chat a thread's notices go to: its owner, else the main chat; null when neither is there. */
  const chatOf = (summary: WorkThreadSummary): ThreadId | null => summary.owner ?? store.mainChat();
  /** Whether a thread stands in a chat's Workbench: its own, or one shared with it. */
  const isOf = (summary: WorkThreadSummary, chat: ThreadId): boolean =>
    summary.owner === chat || shared?.with(summary.id).includes(chat) === true;
  /** Every chat of a thread, the one that leads it first. */
  const chatsOf = (summary: WorkThreadSummary): readonly ThreadId[] => {
    if (context.waitsForChat?.(summary.id) === true) return [];
    const lead = chatOf(summary);
    return shared?.chatsOf(summary) ?? (lead === null ? [] : [lead]);
  };
  const chatNamed = async (chat: ThreadId): Promise<string> =>
    namedChat(chat, (await chatRead(chat)).title);
  /**
   * Tells one chat of a thread; one that can never be told (it is gone) is said there, for the person to hand it on. The
   * files the person sent lie with the chat that leads it: any other is told where.
   */
  const tellOne = async (
    summary: WorkThreadSummary,
    chat: ThreadId,
    text: string,
    extras: Pick<NoticeExtras, "images" | "id"> = {},
  ): Promise<void> => {
    const lead = chatOf(summary);
    const notice = withAppNotice(THREAD_NOTICE_SOURCE, text);
    const file = lead === null || lead === chat ? undefined : await context.chatFile?.(lead);
    await context.tell(chat, file === undefined ? notice : withFilePaths(notice, file), {
      ...extras,
      onFailed: (problem) => {
        const who = chat === lead ? "its chat" : "a chat that shares it";
        void store
          .post(
            summary.id,
            { type: "update", text: `Could not notify ${who}. ${asSentence(problem)}` },
            APP,
          )
          .catch(() => undefined);
      },
    });
  };
  /** Tells a thread's chat, and those that share it. */
  const tellChats = async (summary: WorkThreadSummary, text: string): Promise<void> => {
    for (const chat of chatsOf(summary)) await tellOne(summary, chat, text);
  };
  /** The message of each thread its chats are being told of last. */
  const lastTold = new Map<WorkThreadId, Promise<void>>();
  /**
   * A thread's messages reach its chats as they stand in it: one with a picture takes longer to put together, and the
   * words sent after it, which come at the same moment once a line is back, went ahead of it.
   */
  const inTurn = (thread: WorkThreadId, tell: () => Promise<void>): Promise<void> => {
    const told = (lastTold.get(thread) ?? Promise.resolve()).then(tell, tell);
    lastTold.set(thread, told);
    const isOver = () => {
      if (lastTold.get(thread) === told) lastTold.delete(thread);
    };
    void told.then(isOver, isOver);
    return told;
  };
  /**
   * Hands what the person wrote to the thread's chat. In a shared one every chat gets it, and each is told who answers:
   * two agents that both start on the same words do the work twice. A page sends its words again when the server ended
   * before it answered: told under the id of their entry, they reach the chat once.
   */
  const tellWords = async (
    summary: WorkThreadSummary,
    entry: WorkThreadEntry["id"],
    words: (paths: readonly string[]) => string,
    { paths, inline }: SentImages,
  ): Promise<void> => {
    const textFor = async (chat: ThreadId): Promise<string> =>
      words(await Promise.all(paths.map(async (path) => context.pictureFor?.(chat, path) ?? path)));
    const [lead, ...others] = chatsOf(summary);
    if (lead === undefined) return;
    const extrasFor = (chat: ThreadId) => ({
      images: inline,
      id: noticeId(summary.id, entry, chat),
    });
    if (others.length === 0) return tellOne(summary, lead, await textFor(lead), extrasFor(lead));
    for (const chat of [lead, ...others]) {
      const rest = await Promise.all(
        [lead, ...others].filter((one) => one !== chat).map(chatNamed),
      );
      const answers =
        chat === lead
          ? "This chat leads it: answer, unless the words are meant for another."
          : `The one that leads it, ${rest[0]}, answers: add only what is meant for this chat, or is the part it took.`;
      await tellOne(
        summary,
        chat,
        `${await textFor(chat)}\n\nThe thread is shared: ${rest.join(" and ")} got this too. ${answers}`,
        extrasFor(chat),
      );
    }
  };
  /** Has another chat lead a thread; those that share it hear of it. */
  const handTo = async (id: WorkThreadId, owner: ThreadId | null): Promise<WorkThreadSummary> => {
    const { summary } = await store.post(id, { type: "owner", owner }, PERSON);
    const [to, ...others] = chatsOf(summary);
    if (to === undefined) return summary;
    const news = `the person handed it to ${await chatNamed(to)}, which leads it from now on.`;
    for (const chat of others) await tellOne(summary, chat, `${named(summary)}: ${news}`);
    return summary;
  };
  /** The call a page's post is kept under (`WorkThreadStore.taken`): the same one sent again posts nothing. */
  const callOf = (args: unknown): string | undefined => {
    const sendId = (args as { sendId?: string }).sendId;
    return sendId === undefined ? undefined : `send:${sendId}`;
  };
  /** A message's images as its chat gets them: inline with the notice, and where their files are kept. */
  const sentImages = (
    id: WorkThreadId,
    kept: readonly WorkThreadImage[] | undefined,
    uploads: readonly WorkThreadImageUpload[],
  ): SentImages => ({
    paths: (kept ?? []).map((image) => store.imagePath(id, image.name)),
    inline: uploads.map((upload) => ({
      type: "image",
      data: upload.data,
      mimeType: upload.mimeType,
    })),
  });
  /** Whether an entry is the user's own word; `from`: it was just posted over this connection. */
  const isTheirs = async (
    thread: WorkThreadId,
    entry: WorkThreadEntry | undefined,
    from?: Caller,
  ): Promise<boolean> => {
    if (entry === undefined || context.said === undefined) return true;
    if (from !== undefined) context.said.posted(thread, entry, from.connectionId);
    return context.said.holds(thread, entry);
  };
  /**
   * Whether an ask's answers go to its chat now: some are not sent, and no other of its questions is about to have one. One
   * the person put off, or has to do something for first, is asked days later, and what they had answered beside it stood
   * in the thread until then, with nobody told.
   */
  const isReady = (thread: WorkThreadId, ask: string): boolean => {
    const state = store.askOf(thread, ask);
    if (state === null) return false;
    return (
      state.questions.some(({ id }) => state.answers.has(id) && !state.sent.has(id)) &&
      state.questions.every(
        (question) =>
          state.answers.has(question.id) ||
          away?.until(thread, ask, question.id) !== undefined ||
          types?.of(thread, ask, question) === "do",
      )
    );
  };
  /** The asks whose answers are on their way to the chat now. */
  const handingOver = new Map<string, Promise<WorkThreadSummary>>();
  /**
   * Sends an ask's answers that are ready and not sent yet, one time after another: two answers given at once, or one sent
   * again while the first is still on its way, would each tell the chat of them all.
   */
  const sendReady = async (summary: WorkThreadSummary, ask: string): Promise<WorkThreadSummary> => {
    const key = `${summary.id} ${ask}`;
    const going = handingOver.get(key);
    if (going !== undefined) {
      await going.catch(() => undefined);
      const state = store.askOf(summary.id, ask);
      return state?.questions.some(({ id }) => state.answers.has(id) && !state.sent.has(id))
        ? sendReady(summary, ask)
        : found(summary.id);
    }
    const handing = handOver(summary, ask);
    handingOver.set(key, handing);
    try {
      return await handing;
    } finally {
      handingOver.delete(key);
    }
  };
  /** Hands an ask's answers that are ready to the chat, then marks them sent. */
  const handOver = async (summary: WorkThreadSummary, ask: string): Promise<WorkThreadSummary> => {
    // One changed a moment ago is still being written: the chat gets that one.
    await store.settled();
    const state = store.askOf(summary.id, ask);
    if (state === null) throw new WorkThreadRefused(`There is no ask ${ask}`);
    const ready = state.questions.filter(
      (question) => state.answers.has(question.id) && !state.sent.has(question.id),
    );
    // They went with the last one answered, or with a call whose answer the page's line lost.
    if (ready.length === 0) return found(summary.id);
    // The chat that asked goes on with them; the others of a shared thread hear what was answered.
    const chats = chatsOf(summary);
    const entries = store.read(summary.id)?.entries ?? [];
    const by = entries.find((entry) => entry.id === ask)?.by;
    const answered = ready.flatMap(
      ({ id }) =>
        entries.findLast(
          (entry) =>
            entry.type === "answer" &&
            entry.ask === ask &&
            entry.questionId === id &&
            !entry.answer.skipped,
        ) ?? [],
    );
    const theirs = await Promise.all(answered.map((entry) => isTheirs(summary.id, entry)));
    const vouched = theirs.every(Boolean);
    const plan = ready.find(({ id }) => context.plans?.isPlan(summary.id, ask, id) === true);
    // A plan's answer is for the chat that builds it, whichever of them posted it.
    const asker =
      (plan === undefined
        ? chats.find((chat) => by?.kind === "chat" && by.threadId === chat)
        : undefined) ?? chats[0];
    const planned = plan === undefined ? undefined : state.answers.get(plan.id);
    // What a program may have written is not passed on as the person's yes.
    const next = planned === undefined || !vouched ? null : nextAfter(planned);
    // Its answers' entries: one changed before it was noted as sent is another notice. With their thread, as every thread
    // counts its entries from one: a chat takes an id once.
    const given = entries.filter((entry) => entry.type === "answer" && entry.ask === ask);
    for (const chat of chats) {
      const of = asker === undefined || chat === asker ? undefined : await chatNamed(asker);
      const text = answersNotice(summary, ready, state.answers, of, vouched);
      const words = [text, of === undefined ? next : null].filter((each) => each !== null);
      if (words.length === 0) continue;
      // Only a plan that was skipped has no words of the person's.
      const skipped = text === null ? `${named(summary)}: ` : "";
      const id = noticeId(summary.id, ...given.map((entry) => entry.id), chat);
      await tellOne(summary, chat, `${skipped}${words.join("\n\n")}`, { id });
    }
    const sent = { type: "sent", ask, questionIds: ready.map((question) => question.id) } as const;
    return (await store.post(summary.id, sent, PERSON)).summary;
  };

  // A chat's name and folder are read from its session file, which for a long chat is large and keeps changing: what was
  // read serves every list at once, and one older than a minute is read again in the background, the list not waiting
  // on it; only a chat never read yet is waited for. Lists asked for while one is being made share it (pages read the
  // list on every change, and several pages are open at once: 2,571 slow lists of 0.6 s on 2026-11-30; a list waiting
  // on the minute's re-reads was still 0.5 s, up to 1.6 s, 73 times on 2026-12-09).
  type ChatRead = {
    readonly title: string | null;
    readonly folder: FolderPath | null;
    readonly harness: string | undefined;
  };
  const chatsRead = new Map<ThreadId, ChatRead & { readonly at: number }>();
  const chatsReading = new Map<ThreadId, Promise<ChatRead>>();
  const readChat = (threadId: ThreadId): Promise<ChatRead> => {
    const reading = chatsReading.get(threadId);
    if (reading !== undefined) return reading;
    const read = Promise.all([
      context.titleOf?.(threadId).catch(() => null) ?? null,
      context.folderOf?.(threadId).catch(() => null) ?? null,
      context.harnessOf?.(threadId).catch(() => undefined),
    ])
      .then(([title, folder, harness]) => {
        const fresh = { title: title?.slice(0, 200) ?? null, folder, harness, at: now() };
        chatsRead.set(threadId, fresh);
        return fresh;
      })
      .finally(() => chatsReading.delete(threadId));
    chatsReading.set(threadId, read);
    return read;
  };
  const chatRead = async (threadId: ThreadId): Promise<ChatRead> => {
    const known = chatsRead.get(threadId);
    if (known === undefined) return readChat(threadId);
    if (now() - known.at >= CHAT_TITLE_KEPT_MS) void readChat(threadId);
    return known;
  };
  /** A list being made, and how many changes there had been as it was begun. */
  type Listing = { readonly at: number; readonly list: Promise<WorkThreadList> };
  let listing: Listing | null = null;
  /**
   * The list, or with `owner` that chat's threads alone (and no briefing); with `recent`, the closed threads a page's
   * start does not show only by id (`closed: "recent"`).
   */
  const makeList = async (owner?: ThreadId, recent = false): Promise<WorkThreadList> => {
    await lookedAside;
    const all = store.list().map(shown);
    const mine = owner === undefined ? all : all.filter((thread) => isOf(thread, owner));
    const { threads, left } = recent ? recentOf(mine, now()) : { threads: mine, left: undefined };
    const owners = [
      ...new Set(
        threads.flatMap((thread) => [
          ...(thread.owner === null ? [] : [thread.owner]),
          ...(shared?.with(thread.id) ?? []),
        ]),
      ),
    ];
    const chats =
      context.titleOf === undefined && context.folderOf === undefined
        ? []
        : await Promise.all(
            owners.map(async (threadId) => {
              const { title, folder, harness } = await chatRead(threadId);
              return { threadId, title, folder, ...(harness === undefined ? {} : { harness }) };
            }),
          );
    return {
      threads,
      mainChat: store.mainChat(),
      chats,
      ...(owner === undefined ? { briefing: store.briefing() } : {}),
      ...(left === undefined ? {} : { left }),
    };
  };
  let listingRecent: Listing | null = null;
  /** The list with the titles of the threads it names only by id. */
  const withNames = (list: WorkThreadList): WorkThreadList => {
    const names = (list.left ?? []).flatMap(({ ids }) =>
      ids.map((id) => [id, store.titleOf(id) ?? ""] as const),
    );
    return { ...list, names: Object.fromEntries(names) };
  };
  /** The list for a page that keeps it: whole with a stamp, or only what changed since the stamp it asked with. */
  const listSince = async (
    since: string,
    recent: boolean,
    names: boolean,
  ): Promise<WorkThreadList> => {
    // Taken before the list is made: what changes meanwhile is sent once more next time, never missed.
    const stamp = `${run}:${changes}`;
    const [of, count] = since.split(":");
    const whole = await listOf(recent ? { closed: "recent" } : {});
    if (of !== run) return { ...(names ? withNames(whole) : whole), stamp };
    const at = Number(count);
    const { threads, mainChat, chats, briefing } = whole;
    return {
      threads: threads.filter((thread) => (changedAt.get(thread.id) ?? 0) > at),
      mainChat,
      ...(chats === undefined ? {} : { chats }),
      ...(briefingAt > at && briefing !== undefined ? { briefing } : {}),
      stamp,
      since: "found",
    };
  };

  /**
   * Each post with a `sendId` and its answer (`host.threads-send-once`): a repeat of it (the app's link died before the
   * answer came back) gets the first one's answer and posts nothing. A first one that failed is forgotten, so its repeat
   * goes through. The newest few hundred are kept: an app repeats within minutes.
   */
  const sends = new Map<string, Promise<WorkThreadSummary>>();
  const once = (
    kind: "open" | "message",
    args: unknown,
    post: () => Promise<WorkThreadSummary>,
  ): Promise<WorkThreadSummary> => {
    const sendId = (args as { sendId?: string } | undefined)?.sendId;
    if (sendId === undefined) return post();
    const key = `${kind}\u0000${sendId}`;
    const known = sends.get(key);
    if (known !== undefined) return known;
    const answer = post();
    sends.set(key, answer);
    while (sends.size > REMEMBERED_SENDS) {
      const oldest = sends.keys().next();
      if (oldest.done) break;
      sends.delete(oldest.value);
    }
    answer.catch(() => {
      if (sends.get(key) === answer) sends.delete(key);
    });
    return answer;
  };

  type ListAsked = {
    readonly owner?: ThreadId;
    readonly closed?: "recent";
    readonly names?: true;
    readonly since?: string;
    readonly harnesses?: boolean;
  };
  /** The list as asked for, each chat in it with its harness. */
  const listOf = ({ owner, closed, names, since }: ListAsked): Promise<WorkThreadList> => {
    const recent = closed === "recent";
    if (owner !== undefined) return makeList(owner, recent);
    if (since !== undefined) return listSince(since, recent, names === true);
    if (names === true) return listOf(recent ? { closed: "recent" } : {}).then(withNames);
    // Pages that ask at once share one read of the list, and one of the recent list; not one begun before the latest
    // change, which it lacks: with the stamp of now, that change was never sent to the page (a new chat's name is
    // long to read, and its thread did not show).
    const going = recent ? listingRecent : listing;
    if (going?.at === changes) return going.list;
    const made = { at: changes, list: makeList(undefined, recent) };
    if (recent) listingRecent = made;
    else listing = made;
    return made.list.finally(() => {
      if (listingRecent === made) listingRecent = null;
      if (listing === made) listing = null;
    });
  };
  /** The list for an app that did not ask for harnesses: it would refuse one that names them. */
  const unnamed = (list: WorkThreadList): WorkThreadList =>
    list.chats?.some(({ harness }) => harness !== undefined) === true
      ? { ...list, chats: list.chats.map(({ harness: _, ...chat }) => chat) }
      : list;

  const handlers = {
    list: async (
      args: unknown,
      call?: Pick<PortHandlerContext, "client">,
    ): Promise<WorkThreadList> => {
      if (call?.client === GLANCE_CLIENT)
        return glanced(unnamed(await listOf({ closed: "recent" })));
      const asked = (args ?? {}) as ListAsked;
      const list = await listOf(asked);
      return asked.harnesses === true ? list : unnamed(list);
    },
    read: (args: unknown, call?: Pick<PortHandlerContext, "client">) => {
      const { id, have } = args as { id: string; have?: number };
      const summary = shown(found(id));
      const entries = store.read(summary.id)?.entries ?? [];
      if (have !== undefined) {
        const from = heldOf(entries, have);
        return { summary, entries: entries.slice(from), from };
      }
      return {
        summary,
        entries:
          call?.client === GLANCE_CLIENT ? glanceEntries(entries, toDo(summary.id)) : [...entries],
      };
    },
    glance: async (): Promise<WorkThreadGlance> => {
      const list = glanced(unnamed(await listOf({ closed: "recent" })));
      const asking = list.threads
        .filter((summary) => summary.unanswered > 0)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, GLANCE_READS);
      const reads: WorkThreadGlance["reads"] = {};
      for (const { id } of asking)
        reads[id] = { entries: glanceEntries(store.read(id)?.entries ?? [], toDo(id)) };
      return { list, reads };
    },
    readOpen: (args: unknown) => {
      const {
        owner,
        have = {},
        tails = false,
        piece = READ_OPEN_PIECE,
      } = args as {
        owner: ThreadId;
        have?: Record<string, number>;
        tails?: boolean;
        piece?: number;
      };
      // What the client holds and is no open thread of this chat any more goes too: it takes a thread left out for one
      // that did not change, and opened one closed meanwhile as open, without its last posts.
      const wanted = store
        .list()
        .filter(
          (summary) =>
            ((isOf(summary, owner) && summary.state !== "closed") ||
              Object.hasOwn(have, summary.id)) &&
            have[summary.id] !== summary.entries,
        );
      const threads: { summary: WorkThreadSummary; entries: WorkThreadEntry[]; from?: number }[] =
        [];
      let size = 0;
      let cut = false;
      for (const summary of wanted) {
        if (threads.length > 0 && size >= piece) break;
        const read = store.read(summary.id);
        if (read === null) continue;
        const from = tails ? heldOf(read.entries, have[summary.id] ?? 0) : 0;
        const entries: WorkThreadEntry[] = [];
        size += JSON.stringify(read.summary).length;
        for (const entry of read.entries.slice(from)) {
          // At least one goes with each answer, however long it is.
          if (tails && size >= piece && (entries.length > 0 || threads.length > 0)) {
            cut = true;
            break;
          }
          entries.push(entry);
          size += JSON.stringify(entry).length;
        }
        if (cut && entries.length === 0) break;
        threads.push({ summary: shown(read.summary), entries, ...(tails ? { from } : {}) });
      }
      return cut || threads.length < wanted.length ? { threads, more: true } : { threads };
    },
    open: (args: unknown, from?: Caller): Promise<WorkThreadSummary> =>
      once("open", args, () =>
        forApps(async () => {
          const {
            title,
            kind,
            text,
            to,
            images = [],
            fromMessage,
          } = args as {
            title: string;
            kind: WorkThreadKind;
            text: string;
            to: WorkThreadTarget;
            images?: readonly WorkThreadImageUpload[];
            fromMessage?: boolean;
          };
          const owner =
            to.kind === "chat" ? to.threadId : to.kind === "main" ? store.mainChat() : null;
          if (to.kind === "main" && owner === null)
            throw new WorkThreadRefused("No main chat is set. Select a chat or start a new one.");
          const call = callOf(args);
          const summary = await store.open(
            // Said either way, so only a thread from before the flag is told apart by its title (`titledFromMessage`).
            { title, kind, text, owner, fromMessage: fromMessage === true },
            PERSON,
            images,
            call,
          );
          if (call !== undefined && store.taken(call)?.told === true) return summary;
          const first = store.read(summary.id)?.entries[0];
          const theirs = await isTheirs(summary.id, first, from);
          const sent = sentImages(
            summary.id,
            first?.type === "created" ? first.images : undefined,
            images,
          );
          const words = (paths: readonly string[]) =>
            openedNotice(summary, kind, text, paths, theirs);
          if (to.kind !== "new" || summary.owner !== null) {
            await tellWords(summary, first?.id ?? "e1", words, sent);
            if (call !== undefined) await store.told(call);
            return summary;
          }
          let took: ThreadId | null;
          try {
            const notice = withAppNotice(THREAD_NOTICE_SOURCE, words(sent.paths));
            took = await context.start(to.folder, notice, sent.inline);
            if (call !== undefined) await store.told(call);
          } catch (error) {
            throw new AppFailure({
              code: "unavailable",
              message: `The thread was created, but no chat could be reached. ${asSentence(error instanceof Error ? error.message : String(error))}`,
              retryable: false,
            });
          }
          if (took === null) return summary;
          return (await store.post(summary.id, { type: "owner", owner: took }, APP)).summary;
        }),
      ),
    message: (args: unknown, from?: Caller): Promise<WorkThreadSummary> =>
      once("message", args, () =>
        forApps(async () => {
          const {
            id,
            text,
            images = [],
          } = args as { id: string; text: string; images?: readonly WorkThreadImageUpload[] };
          if (text === "" && images.length === 0)
            throw new WorkThreadRefused("Enter a message or add an image.");
          const before = found(id);
          const call = callOf(args);
          const known = call === undefined ? null : store.taken(call);
          if (known?.told === true) return before;
          // Writing in a closed thread reopens it: a reply is never left where neither of you looks.
          if (before.state === "closed" && known === null)
            await store.post(before.id, { type: "state", state: "open" }, PERSON);
          const { summary, entry } = await store.post(
            before.id,
            { type: "message", text },
            PERSON,
            images,
            call,
          );
          await inTurn(summary.id, async () => {
            const theirs = await isTheirs(summary.id, entry, from);
            const sent = sentImages(
              summary.id,
              entry.type === "message" ? entry.images : undefined,
              images,
            );
            const words = (paths: readonly string[]) => messageNotice(summary, text, paths, theirs);
            await tellWords(summary, entry.id, words, sent);
            if (call !== undefined) await store.told(call);
          });
          return summary;
        }),
      ),
    image: async (args: unknown) => {
      const { id, name } = args as { id: string; name: string };
      const image = await store.image(found(id).id, name);
      if (image === null)
        throw new AppFailure({
          code: "not_found",
          message: `The thread ${id} has no image ${name}.`,
          retryable: false,
        });
      return image;
    },
    waiting: async (): Promise<WaitingQuestions> => {
      await lookedAside;
      const asking = store
        .list()
        .filter(
          ({ id, state, unanswered }) => state === "open" && unanswered > 0 && !aside.has(id),
        );
      const byThread = await Promise.all(
        asking.map(async (thread) => {
          const { id, title } = thread;
          const chat = chatOf(thread);
          const chatTitle = chat === null ? null : (await chatRead(chat)).title;
          const entries = store.read(id)?.entries ?? [];
          return entries.flatMap((entry, at): WaitingQuestion[] => {
            if (entry.type !== "question") return [];
            const answers = store.askOf(id, entry.id)?.answers;
            // A question that says itself why it is asked needs no more.
            const words = wordsBeside(entries, at);
            return entry.questions
              .filter((question) => answers?.has(question.id) !== true)
              .map((question) => {
                const until = away?.until(id, entry.id, question.id);
                return {
                  thread: id,
                  title,
                  chat,
                  chatTitle,
                  ask: entry.id,
                  askedAt: entry.at,
                  question,
                  ...(words === undefined || question.context !== undefined ? {} : { words }),
                  ...(until === undefined ? {} : { until }),
                };
              });
          });
        }),
      );
      const lastAsked = (questions: readonly WaitingQuestion[]): number =>
        questions.at(-1)?.askedAt ?? 0;
      return { questions: byThread.sort((a, b) => lastAsked(b) - lastAsked(a)).flat() };
    },
    putAway: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, ask, questionId, until } = args as {
          id: string;
          ask: string;
          questionId: string;
          until: number | null;
        };
        const thread = found(id).id;
        const asked = store.askOf(thread, ask);
        if (away === undefined || !asked?.questions.some((question) => question.id === questionId))
          throw new WorkThreadRefused(`The thread ${id} does not have this question.`);
        // Answered from another device meanwhile: there is nothing to come back to.
        if (!asked.answers.has(questionId)) await away.set(thread, ask, questionId, until);
        const { summary } = store.read(thread) ?? { summary: found(id) };
        tell(summary);
        // The others of its ask wait for it no longer.
        return isReady(thread, ask) ? sendReady(summary, ask) : summary;
      }),
    setQuestionType: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, ask, questionId, type } = args as {
          id: string;
          ask: string;
          questionId: string;
          type: WorkThreadQuestionType;
        };
        const thread = found(id).id;
        const asked = store.askOf(thread, ask);
        if (types === undefined || !asked?.questions.some((question) => question.id === questionId))
          throw new WorkThreadRefused(`The thread ${id} does not have this question.`);
        // Answered from another device meanwhile: it needs nothing any more.
        if (!asked.answers.has(questionId)) await types.set(thread, ask, questionId, type);
        // What takes the person's hands, or their knowledge, is no choice their chat can make for them.
        if (type !== "decide") await context.clocks?.stop(thread, ask, questionId);
        return isReady(thread, ask) ? sendReady(found(id), ask) : found(id);
      }),
    stopQuestionClock: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, ask, questionId } = args as { id: string; ask: string; questionId: string };
        const thread = found(id).id;
        await context.clocks?.stop(thread, ask, questionId);
        return found(id);
      }),
    answer: (args: unknown, from?: Caller): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, ask, questionId, answer } = args as {
          id: string;
          ask: string;
          questionId: string;
          answer: WorkThreadAnswer;
        };
        const before = found(id);
        // Those on their way to the chat are answered: a change of one now would never reach it.
        await handingOver.get(`${before.id} ${ask}`)?.catch(() => undefined);
        // The same answer again (its page lost the link before it heard that it was taken) is no second one.
        const given = store.askOf(before.id, ask)?.answers.get(questionId);
        const again = given !== undefined && JSON.stringify(given) === JSON.stringify(answer);
        const said = again
          ? undefined
          : await store.post(before.id, { type: "answer", ask, questionId, answer }, PERSON);
        await isTheirs(before.id, said?.entry, from);
        const summary = said?.summary ?? before;
        // Also when a server stopped between the answer and the sending: they go now.
        return isReady(summary.id, ask) ? sendReady(summary, ask) : summary;
      }),
    sendAnswers: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, ask } = args as { id: string; ask: string };
        return sendReady(found(id), ask);
      }),
    quotes: async (args: unknown) => {
      const asked = args as { id: string } | { owner: ThreadId };
      const of =
        "id" in asked
          ? [found(asked.id)]
          : store.list().filter((one) => isOf(one, asked.owner) && one.state !== "closed");
      const threads: Record<string, WorkThreadQuotes> = {};
      for (const { id } of of) {
        const under = (await context.quotes?.of(id)) ?? {};
        if (Object.keys(under).length > 0) threads[id] = under;
      }
      return { threads };
    },
    setState: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, state } = args as { id: string; state: WorkThreadState };
        const before = found(id);
        if (before.state === state) return before;
        if (state === "closed") return closeIt(before.id, PERSON);
        const { summary } = await store.post(before.id, { type: "state", state }, PERSON);
        // Its chat hears of it, so it takes up a thread the person reopened.
        await tellChats(summary, stateNotice(summary));
        return summary;
      }),
    setKind: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, kind } = args as { id: string; kind: WorkThreadSortedKind };
        const before = found(id);
        if (before.kind === kind) return before;
        const { summary } = await store.post(before.id, { type: "kind", kind }, PERSON);
        // Its chat hears of it, so it keeps the person's choice rather than sorting the thread again.
        await tellChats(summary, kindNotice(summary));
        return summary;
      }),
    setTitle: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, title } = args as { id: string; title: string };
        const before = found(id);
        if (before.title === title && before.named === "person") return before;
        const { summary } = await store.post(before.id, { type: "title", title }, PERSON);
        // Its chat hears of it, so it keeps the person's name rather than naming the thread again.
        await tellChats(summary, titleNotice(summary));
        return summary;
      }),
    setTags: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, tags } = args as { id: string; tags: string[] };
        const before = found(id);
        const next = [...new Set(tags)];
        if (JSON.stringify(before.tags ?? []) === JSON.stringify(next)) return before;
        // Tags are for finding threads, not for the work: the chat is not told.
        const { summary } = await store.post(before.id, { type: "tags", tags: next }, PERSON);
        return summary;
      }),
    search: (args: unknown): Promise<{ ids: WorkThreadId[] }> =>
      Promise.resolve({ ids: store.search((args as { query: string }).query) }),
    setOwner: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, owner } = args as { id: string; owner: ThreadId | null };
        const before = found(id);
        if (before.owner === owner) return before;
        const summary = await handTo(before.id, owner);
        const [to] = chatsOf(summary);
        if (to !== undefined) await tellOne(summary, to, handedNotice(summary));
        return summary;
      }),
    share: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, chat, on } = args as { id: string; chat: ThreadId; on: boolean };
        const before = found(id);
        if (shared === undefined)
          throw new WorkThreadRefused("This server does not support shared threads.");
        const changed = await (on
          ? shared.share(before.id, chat)
          : shared.unshare(before.id, chat));
        if (!changed) return before;
        const { title } = await chatRead(chat);
        const other = title === null ? "another chat" : `the chat “${title}”`;
        const text = `${on ? "Shared" : "No longer shared"} with ${other}.`;
        const { summary } = await store.post(before.id, { type: "update", text }, APP);
        const chats = chatsOf(summary);
        const lead = await chatNamed(chats[0] ?? chat);
        const first = store.read(before.id)?.entries[0];
        await tellOne(
          summary,
          chat,
          on
            ? sharedNotice(
                summary,
                first?.type === "created" && first.by.kind === "person" ? first.text : "",
                lead,
              )
            : `${named(summary)}: the person took this chat off it. Stop work on it; what is written there does not reach this chat any more.`,
        );
        const news = on
          ? `the person shared it with ${namedChat(chat, title)}. ${sharedRules(lead)}`
          : `the person stopped sharing it with ${namedChat(chat, title)}, which works on it no more.`;
        for (const one of chats)
          if (one !== chat) await tellOne(summary, one, `${named(summary)}: ${news}`);
        return summary;
      }),
    seen: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, at } = args as { id: string; at: number };
        return store.seen(found(id).id, at);
      }),
    setPinned: (args: unknown): Promise<WorkThreadSummary> =>
      forApps(async () => {
        const { id, pinned } = args as { id: string; pinned: boolean };
        // A pin is the person's own order of their list, not the work's: the chat is not told.
        return store.setPinned(found(id).id, pinned);
      }),
    setMainChat: async (args: unknown): Promise<null> => {
      await store.setMainChat((args as { threadId: ThreadId | null }).threadId);
      context.publish(changed, { id: null, at: now() });
      return null;
    },
  };
  /**
   * A thread was closed by no chat of it: the chats that share it, the one that asked for the work among them, hear of it.
   * `how`: by what; `whom`: only these.
   */
  const tellClosed = async (
    summary: WorkThreadSummary,
    entry: string,
    how: string,
    whom: (chat: ThreadId) => boolean = () => true,
  ): Promise<void> => {
    const others = chatsOf(summary).slice(1).filter(whom);
    if (others.length === 0) return;
    const also = await askedFor(store, context.quotes, summary.id);
    const what = `${named(summary)}: ${how}`;
    for (const chat of others)
      await context.tell(chat, withAppNotice(CHAT_THREAD_NOTICE_SOURCE, `${what}${also(chat)}`), {
        id: noticeId(summary.id, entry, chat),
      });
  };
  /** Tells the chats of a close by the person, so its own stops work on it, or by a job, with its words. */
  const tellEnd = async (
    summary: WorkThreadSummary,
    { id: entry, by }: Pick<WorkThreadEntry, "id" | "by">,
    text?: string,
  ): Promise<void> => {
    if (by.kind !== "person")
      return tellClosed(
        summary,
        entry,
        `a job closed it as it ended (thread_read with its id has the whole timeline)${text === undefined ? "." : `, with these words:\n\n${setIn(text)}`}`,
      );
    // One that asked another for it may have waited for this end.
    const askedOf = await askedFor(store, context.quotes, summary.id);
    for (const chat of chatsOf(summary)) {
      const asked = askedOf(chat);
      const words =
        asked === ""
          ? stateNotice(summary)
          : `${named(summary)}: the person closed it: no more work is done in it (thread_read with its id has the whole timeline).${asked}`;
      await tellOne(summary, chat, words, { id: noticeId(summary.id, entry, chat) });
    }
  };
  /** Closes a thread and tells its chats; the call it is kept under says to the next server whether they were told. */
  const closeIt = async (
    id: WorkThreadId,
    by: WorkThreadAuthor,
    text?: string,
  ): Promise<WorkThreadSummary> => {
    const call = `${ENDS}${crypto.randomUUID()}`;
    const closed = { type: "state", state: "closed" } as const;
    const { summary, entry } = await store.post(id, closed, by, [], call);
    await tellEnd(summary, entry, text);
    await store.told(call);
    return summary;
  };
  const hook = (args: unknown): Promise<WorkThreadSummary> =>
    forApps(async () => {
      const parsed = WorkThreadHook.safeParse(args);
      if (!parsed.success)
        throw new WorkThreadRefused(parsed.error.issues[0]?.message ?? "bad hook");
      const { id, step, text, kind, title, eta, close } = parsed.data;
      let summary = found(id);
      const kindNow = { ...summary, kind: kind ?? summary.kind };
      const noStep = step === undefined ? null : (context.plans?.heldBack(kindNow) ?? null);
      const toClose = close === true && summary.state !== "closed";
      const noClose = toClose ? (context.plans?.heldBack(kindNow, { by: null }) ?? null) : null;
      const closes = toClose && noClose === null;
      if (eta !== undefined) await context.etas?.set(summary.id, readEta(eta, now()));
      if (step !== undefined && noStep === null) {
        const progress = summary.progress;
        if (progress === null) throw new WorkThreadRefused(`The thread ${id} has no steps`);
        const at =
          typeof step === "number"
            ? step - 1
            : (progress.steps ?? []).findIndex((name) => name.toLowerCase() === step.toLowerCase());
        if (at < 0 || at >= progress.total)
          throw new WorkThreadRefused(
            `The thread ${id} has no step ${typeof step === "number" ? step : `"${step}"`}${progress.steps === undefined ? "" : `. Its steps are ${progress.steps.join(", ")}`}`,
          );
        if (at + 1 > progress.done)
          summary = (
            await store.post(
              summary.id,
              { type: "progress", progress: { ...progress, done: at + 1 } },
              APP,
            )
          ).summary;
      }
      if (text !== undefined)
        summary = (await store.post(summary.id, { type: "update", text }, APP)).summary;
      if (kind !== undefined && summary.kind !== kind)
        summary = (await store.post(summary.id, { type: "kind", kind }, APP)).summary;
      // A name the person gave stands, as it does against a chat's.
      if (title !== undefined && summary.title !== title && summary.named !== "person")
        summary = (await store.post(summary.id, { type: "title", title }, APP)).summary;
      if (closes) summary = await closeIt(summary.id, APP, text);
      // The job is over and comes back no more: what else it had to say stands in the thread by now.
      const why = noClose ?? noStep;
      if (why !== null)
        throw new WorkThreadRefused(
          [
            text === undefined ? null : "The text was posted.",
            noStep === null ? null : "The step was not marked as completed.",
            noClose === null ? null : "The thread was not closed.",
            why,
          ]
            .filter((part) => part !== null)
            .join(" "),
        );
      return summary;
    });
  return {
    registration: { port: WorkThreadsPort, context, handlers },
    stop,
    refreshed: () => {
      changes += 1;
      briefingAt = changes;
      context.publish(changed, { id: null, at: now() });
    },
    hook,
    setAside: async () => {
      await lookAside();
      return aside;
    },
    openIn: (chat) => store.list().filter((one) => isOf(one, chat) && one.state !== "closed"),
    goOver: async (id, from, to) => {
      const { owner } = found(id);
      if (owner === from) {
        await handTo(id, to);
        return;
      }
      await shared?.share(id, to);
      await shared?.unshare(id, from);
      const text = `${await chatNamed(to)} goes on here in the place of ${await chatNamed(from)}.`;
      const { summary } = await store.post(id, { type: "update", text }, APP);
      for (const chat of chatsOf(summary))
        if (chat !== to) await tellOne(summary, chat, `${named(summary)}: ${text}`);
    },
    cameBack: (threads) => {
      for (const id of new Set(threads)) {
        aside.delete(id);
        const summary = store.read(id)?.summary;
        if (summary !== undefined) tell(summary);
      }
    },
    closedByItself: async (id) => {
      const { summary, entries = [] } = store.read(id) ?? {};
      if (summary !== undefined)
        await tellClosed(
          summary,
          entries.at(-1)?.id ?? "",
          "it is answered, and closed by itself (thread_read with its id has the whole timeline).",
          (chat) => context.sleeps?.(chat) === true,
        );
    },
    tellUntold: async () => {
      for (const [call, { thread, entry }] of store.untold(ENDS)) {
        const { summary, entries = [] } = store.read(thread) ?? {};
        const end = entries.findLast(({ type }) => type === "state");
        // Opened again since, it did not end.
        if (summary?.state === "closed" && end?.id === entry) await tellEnd(summary, end);
        await store.told(call);
      }
      for (const summary of store.list().filter(({ state }) => state === "open")) {
        const entries = store.read(summary.id)?.entries ?? [];
        for (const { id: ask, type } of entries) {
          const state = type === "question" ? store.askOf(summary.id, ask) : null;
          if (state === null) continue;
          const left = state.questions.filter(
            ({ id }) => state.answers.has(id) && !state.sent.has(id),
          );
          const isPlan = left.some(({ id }) => context.plans?.isPlan(summary.id, ask, id) === true);
          // An ask's answers go together as the last one is given: that server ended just then, and the page that would
          // have given it again is gone as well. One of long ago is left: its chat has gone on without it.
          const isWhole =
            isReady(summary.id, ask) &&
            left.every(({ id }) => {
              const given = entries.findLast(
                (entry) => entry.type === "answer" && entry.ask === ask && entry.questionId === id,
              );
              return given?.by.kind === "person" && given.at > now() - TOLD_LATE_MS;
            });
          if (isPlan || isWhole) await sendReady(summary, ask);
        }
      }
    },
    goAhead: async ({ thread, ask, question: questionId, pick, undo }) => {
      // The person's answers on their way, and those given meanwhile: neither tells the chat of this one as theirs.
      const key = `${thread} ${ask}`;
      await handingOver.get(key)?.catch(() => undefined);
      const state = store.askOf(thread, ask);
      const question = state?.questions.find(({ id }) => id === questionId);
      const summary = store.read(thread)?.summary;
      if (state === null || question === undefined || summary?.state !== "open") return;
      const note = `${WORK_THREAD_WENT_AHEAD} ${undo}`;
      const given = state.answers.get(questionId);
      // The person answered it, and the others of its ask are still to come; or it went ahead already.
      if (state.sent.has(questionId) || (given !== undefined && given.note !== note)) return;
      if (given === undefined)
        await store.post(
          thread,
          { type: "answer", ask, questionId, answer: { picked: [pick], note, skipped: false } },
          APP,
        );
      const telling = tellChats(
        summary,
        `${named(summary)}: nobody answered ${titled(question.header ?? question.question)} (${goingOn(questionId)}) in the time you gave, so go on with the option you recommended: ${goingOn(pick)}. How you said it is taken back: ${goingOn(undo)}. The user sees both in the thread and may still want it undone.`,
      );
      const handing = telling
        .then(() => store.post(thread, { type: "sent", ask, questionIds: [questionId] }, APP))
        .then((posted) => posted.summary);
      handingOver.set(key, handing);
      const after = await handing.finally(() => handingOver.delete(key));
      // What the person answered of the same ask waited for this one.
      if (isReady(thread, ask)) await sendReady(after, ask);
    },
  };
}
