/**
 * Workbench threads: one place per bug, feature or piece of work, private to the app (never on GitHub). A thread is a
 * timeline of entries, kept on the server one line each in `<app data>/threads/<id>.jsonl`: who opened it and why, the
 * agent's updates and progress, its questions and the person's answers, messages both ways, links (the chats working
 * on it, commits, issues, releases) and its state. A thread is owned by a chat (omp's session, `ThreadId`), which gets
 * the person's answers and messages; a "work thread" is never that chat itself.
 */
import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort, HarnessId } from "../../core/envelope";
import { FolderPath, ThreadId } from "../../core/ids";

/** The longest title, text, question and link label; the most questions in one ask, choices in one question. */
export const WORK_THREAD_TITLE_MAX = 200;
export const WORK_THREAD_TEXT_MAX = 20_000;
export const WORK_THREAD_QUESTIONS_MAX = 20;
export const WORK_THREAD_OPTIONS_MAX = 20;
export const WORK_THREAD_LABEL_MAX = 200;
export const WORK_THREAD_STEPS_MAX = 50;
export const WORK_THREAD_TAGS_MAX = 12;

/**
 * A tag on a thread (#146): a short word as the person or a chat named it, kept lowercase (letters and digits, then
 * also `.`, `-`, `_`), so `iOS` and `ios` are one tag.
 */
export const WorkThreadTag = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(32)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u, "expected a tag: letters and digits, then . - _");
export const WorkThreadTags = z.array(WorkThreadTag).max(WORK_THREAD_TAGS_MAX);

/** A thread's id: short, so an agent can carry it (`thread_update {id}`). */
export const WorkThreadId = z
  .string()
  .regex(/^[a-z0-9]{6,32}$/, "expected a thread id")
  .brand<"WorkThreadId">();
export type WorkThreadId = z.infer<typeof WorkThreadId>;

/**
 * What the thread is about. The daily briefing keeps its own thread. `new`: not sorted yet, as a thread the person opens
 * from Workbench's message box starts; the chat that takes it gives it its kind (a `kind` entry).
 */
export const WorkThreadKind = z.enum(["new", "bug", "feature", "task", "question", "briefing"]);
export type WorkThreadKind = z.infer<typeof WorkThreadKind>;

/**
 * Where it stands, as a repository's issues: open while there is work, closed once it is done or dropped. What waits on
 * the person is not a state: it shows from the thread's unanswered questions.
 */
export const WorkThreadState = z.enum(["open", "closed"]);
export type WorkThreadState = z.infer<typeof WorkThreadState>;

/** The words releases before Open/Closed wrote, in threads' files and in chats still running their tools. */
const OLDER_STATES: Readonly<Record<string, WorkThreadState>> = {
  in_progress: "open",
  waiting: "open",
  done: "closed",
};

/** A state as it may be written: open or closed, or an older release's word for one of them. */
export const WorkThreadStateWritten = z.preprocess(
  (value) => (typeof value === "string" ? (OLDER_STATES[value] ?? value) : value),
  WorkThreadState,
);

/** Who wrote an entry: the person (a page), a chat's agent (named by its chat), or the app itself. */
export const WorkThreadAuthor = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("person") }),
  z.strictObject({
    kind: z.literal("chat"),
    threadId: ThreadId,
    /** The chat's name when it wrote; null before omp named it. */
    title: z.string().max(WORK_THREAD_TITLE_MAX).nullable(),
  }),
  z.strictObject({ kind: z.literal("app") }),
]);
export type WorkThreadAuthor = z.infer<typeof WorkThreadAuthor>;

const Title = z.string().trim().min(1).max(WORK_THREAD_TITLE_MAX);
const Text = z.string().trim().min(1).max(WORK_THREAD_TEXT_MAX);
/** A thread's first text: empty when the person opened it with its title only. */
const FirstText = z.string().trim().max(WORK_THREAD_TEXT_MAX);
const Label = z.string().trim().min(1).max(WORK_THREAD_LABEL_MAX);

/** The image types a message may carry: those omp's models read. */
export const WORK_THREAD_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;
const ImageType = z.enum(WORK_THREAD_IMAGE_TYPES);
/** The most images one message carries, and their bytes together: as the chat's own message box takes them. */
export const WORK_THREAD_IMAGES_MAX = 8;
export const WORK_THREAD_IMAGE_BYTES_MAX = 10 * 1024 * 1024;

/**
 * An image the person sent with a message: kept beside the thread's file (`<app data>/threads/<id>.files/<name>`), the
 * entry naming it (`e3-1.png`: the entry's id, its place in the message).
 */
export const WorkThreadImage = z.strictObject({
  name: z.string().regex(/^e\d{1,6}-\d{1,2}\.(png|jpg|gif|webp)$/),
  mimeType: ImageType,
  bytes: z.number().int().min(1),
});
export type WorkThreadImage = z.infer<typeof WorkThreadImage>;
const IMAGE_EXTENSIONS: Readonly<Record<WorkThreadImage["mimeType"], string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};
/** The name of the `index`th image (from 0) of the entry `entryId`. */
export const workThreadImageName = (
  entryId: string,
  index: number,
  mimeType: WorkThreadImage["mimeType"],
): string => `${entryId}-${index + 1}.${IMAGE_EXTENSIONS[mimeType]}`;
const Images = z.array(WorkThreadImage).max(WORK_THREAD_IMAGES_MAX).optional();

/** An image as a page sends it: its bytes in base64 (at most 10 MB of bytes, a third more in base64). */
export const WorkThreadImageUpload = z.strictObject({
  data: z
    .string()
    .min(1)
    .max(Math.ceil((WORK_THREAD_IMAGE_BYTES_MAX * 4) / 3) + 4),
  mimeType: ImageType,
});
export type WorkThreadImageUpload = z.infer<typeof WorkThreadImageUpload>;
const Uploads = z.array(WorkThreadImageUpload).max(WORK_THREAD_IMAGES_MAX).optional();

/** How far the work is: `done` of `total` steps, with the steps' names when the agent gave them. */
export const WorkThreadProgress = z
  .strictObject({
    done: z.number().int().min(0),
    total: z.number().int().min(1).max(WORK_THREAD_STEPS_MAX),
    steps: z.array(Label).max(WORK_THREAD_STEPS_MAX).optional(),
  })
  .refine((progress) => progress.done <= progress.total, "done is more than total")
  .refine(
    (progress) => progress.steps === undefined || progress.steps.length === progress.total,
    "steps must name every step",
  );
export type WorkThreadProgress = z.infer<typeof WorkThreadProgress>;

/** Something the thread points at. */
export const WorkThreadLink = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("chat"),
    threadId: ThreadId,
    title: z.string().max(WORK_THREAD_TITLE_MAX).nullable(),
  }),
  z.strictObject({
    kind: z.literal("commit"),
    sha: z.string().regex(/^[0-9a-f]{7,40}$/),
    repo: Label.optional(),
  }),
  z.strictObject({ kind: z.literal("issue"), url: z.url(), title: Label.optional() }),
  z.strictObject({ kind: z.literal("release"), version: Label }),
  z.strictObject({ kind: z.literal("url"), url: z.url(), title: Label.optional() }),
  /** Another Workbench thread; it opens in the Workbench of the chat it belongs to. */
  z.strictObject({ kind: z.literal("thread"), id: WorkThreadId, title: Label.optional() }),
]);
export type WorkThreadLink = z.infer<typeof WorkThreadLink>;

/** One question of an ask, as `thread_ask` takes it. */
export const WorkThreadQuestion = z.strictObject({
  /** The agent's id for it, unique in its ask. */
  id: z.string().trim().min(1).max(64),
  question: Text,
  header: Label.optional(),
  /** Why it asks and what each answer changes, in Markdown. */
  context: z.string().max(WORK_THREAD_TEXT_MAX).optional(),
  /** None: the person writes the answer. */
  options: z
    .array(
      z.strictObject({
        label: Label,
        description: z.string().max(WORK_THREAD_TEXT_MAX).optional(),
      }),
    )
    .max(WORK_THREAD_OPTIONS_MAX),
  multi: z.boolean(),
  recommended: z.number().int().min(0).optional(),
});
export type WorkThreadQuestion = z.infer<typeof WorkThreadQuestion>;

/** What the person did with one question: the choices picked and a written answer, with a note; or a skip. */
export const WorkThreadAnswer = z.strictObject({
  picked: z.array(Label).max(WORK_THREAD_OPTIONS_MAX),
  typed: z.string().max(WORK_THREAD_TEXT_MAX).optional(),
  note: z.string().max(WORK_THREAD_TEXT_MAX).optional(),
  skipped: z.boolean(),
});
export type WorkThreadAnswer = z.infer<typeof WorkThreadAnswer>;

/** The note on an answer a chat recorded for the person, who gave it in the chat (`thread_resolve`). */
export const WORK_THREAD_ANSWERED_IN_CHAT = "Answered in the chat";

/**
 * How the note of a question its chat withdrew starts (`thread_resolve` with `withdraw`): a skipped answer the person
 * did not give, the chat's reason after the colon (a later step made it moot, it no longer applies).
 */
export const WORK_THREAD_WITHDRAWN = "Withdrawn by the chat:";

/**
 * How the note of an answer starts that the app gave for a question whose time was over (`WorkThreadQuestionClock`): how
 * it is taken back follows.
 */
export const WORK_THREAD_WENT_AHEAD = "Continued without an answer. To undo this:";
/** How it started before 2027: saved answers still hold it. */
const WENT_AHEAD_BEFORE = "Nobody had answered in time, so it went ahead. To take it back:";
export const isWentAheadNote = (note: string | undefined): boolean =>
  note !== undefined &&
  (note.startsWith(WORK_THREAD_WENT_AHEAD) || note.startsWith(WENT_AHEAD_BEFORE));

/** Where a job on the server's computer ticks a thread's step, posts to it or closes it (`omp-app thread`). */
export const WORK_THREAD_HOOK_PATH = "/threads/hook";

/** The kinds a thread can be given once opened: not unsorted again, never the daily briefing. */
export const WorkThreadSortedKind = WorkThreadKind.exclude(["new", "briefing"]);
export type WorkThreadSortedKind = z.infer<typeof WorkThreadSortedKind>;

/**
 * What a job tells a thread when it ends (`omp-app thread <id> --step … --text … --kind … --title … --eta … --close`): the
 * step it finished (by its name, or its number from 1), words to post, the kind it is, its name, when its work is there,
 * whether the thread is done. At least one of them.
 */
export const WorkThreadHook = z
  .strictObject({
    id: WorkThreadId,
    step: z
      .union([z.string().trim().min(1).max(WORK_THREAD_LABEL_MAX), z.number().int().min(1)])
      .optional(),
    text: z.string().trim().min(1).max(WORK_THREAD_TEXT_MAX).optional(),
    kind: WorkThreadSortedKind.optional(),
    title: Title.optional(),
    /** As a chat writes it: `+90m`, an ISO time with its zone, `none` (`readEta`). */
    eta: z.string().trim().min(1).max(60).optional(),
    close: z.boolean().optional(),
  })
  .refine(
    (hook) =>
      hook.step !== undefined ||
      hook.text !== undefined ||
      hook.kind !== undefined ||
      hook.title !== undefined ||
      hook.eta !== undefined ||
      hook.close === true,
    "Enter at least one of --step, --text, --kind, --title, --eta or --close.",
  );
export type WorkThreadHook = z.infer<typeof WorkThreadHook>;

/**
 * What can be added to a thread after it is opened (the entry without its id, time and author, which the store
 * gives). `update` is the agent's progress note; `answer` answers one question of an ask and may be changed until
 * `sent` hands that ask's answers to the owning chat.
 */
const UpdatePost = z.strictObject({
  type: z.literal("update"),
  text: Text,
  progress: WorkThreadProgress.optional(),
});
const ProgressPost = z.strictObject({ type: z.literal("progress"), progress: WorkThreadProgress });
const QuestionPost = z.strictObject({
  type: z.literal("question"),
  questions: z.array(WorkThreadQuestion).min(1).max(WORK_THREAD_QUESTIONS_MAX),
});
const AnswerPost = z.strictObject({
  type: z.literal("answer"),
  /** The `question` entry's id. */
  ask: z.string().min(1).max(64),
  questionId: z.string().min(1).max(64),
  answer: WorkThreadAnswer,
});
const SentPost = z.strictObject({
  type: z.literal("sent"),
  ask: z.string().min(1).max(64),
  questionIds: z.array(z.string().min(1).max(64)).min(1).max(WORK_THREAD_QUESTIONS_MAX),
});
/** The person writes in the thread: words, images, or both (the images kept beside the thread). */
const MessagePost = z.strictObject({ type: z.literal("message"), text: FirstText, images: Images });
const LinkPost = z.strictObject({ type: z.literal("link"), link: WorkThreadLink });
const StatePost = z.strictObject({ type: z.literal("state"), state: WorkThreadStateWritten });
/** The chat that owns the thread changes (null: none, the main chat takes it). */
const OwnerPost = z.strictObject({ type: z.literal("owner"), owner: ThreadId.nullable() });
/** What the thread is about, as its chat sorted it (a thread opened as `new` gets its kind this way). */
const KindPost = z.strictObject({
  type: z.literal("kind"),
  kind: WorkThreadKind.exclude(["new", "briefing"]),
});
/**
 * The thread goes under a parent thread, as a sub-thread (a bundled request split, as a repository's sub-issues), or
 * out of it (null). One level: a sub-thread has no sub-threads.
 */
const ParentPost = z.strictObject({ type: z.literal("parent"), parent: WorkThreadId.nullable() });
/** The thread's tags from now on, the whole set (none: an empty one). */
const TagsPost = z.strictObject({ type: z.literal("tags"), tags: WorkThreadTags });
/**
 * The thread's name from now on: its chat names a thread the person opened from the box (titled with their first
 * words until then), or the person renames it.
 */
const TitlePost = z.strictObject({ type: z.literal("title"), title: Title });

export const WorkThreadPost = z.discriminatedUnion("type", [
  UpdatePost,
  ProgressPost,
  QuestionPost,
  AnswerPost,
  SentPost,
  MessagePost,
  LinkPost,
  StatePost,
  OwnerPost,
  KindPost,
  ParentPost,
  TagsPost,
  TitlePost,
]);
export type WorkThreadPost = z.infer<typeof WorkThreadPost>;

/**
 * How a thread is opened: its title, kind, first text (empty: the title says it all), and the chat that owns it (null:
 * none yet).
 */
export const OpenWorkThreadArgs = z.strictObject({
  title: Title,
  kind: WorkThreadKind,
  text: FirstText,
  owner: ThreadId.nullable(),
  /** Images the person opened it with, kept beside it. */
  images: Images,
  /** The thread it is a sub-thread of (a piece of a bundled request); absent: none. */
  parent: WorkThreadId.optional(),
  /** The title is the start of the person's message (Workbench's box), not a name they gave: its chat names it. */
  fromMessage: z.boolean().optional(),
});
export type OpenWorkThreadArgs = z.infer<typeof OpenWorkThreadArgs>;

/** Every entry's id (`e1`, `e2`, … in its thread), time (epoch ms) and author. */
const EntryHead = { id: z.string().min(1).max(64), at: z.number(), by: WorkThreadAuthor };

/** One line of a thread's file: the first is always `created`. */
export const WorkThreadEntry = z.discriminatedUnion("type", [
  OpenWorkThreadArgs.extend({ ...EntryHead, type: z.literal("created") }),
  UpdatePost.extend(EntryHead),
  ProgressPost.extend(EntryHead),
  QuestionPost.extend(EntryHead),
  AnswerPost.extend(EntryHead),
  SentPost.extend(EntryHead),
  MessagePost.extend(EntryHead),
  LinkPost.extend(EntryHead),
  StatePost.extend(EntryHead),
  OwnerPost.extend(EntryHead),
  KindPost.extend(EntryHead),
  ParentPost.extend(EntryHead),
  TagsPost.extend(EntryHead),
  TitlePost.extend(EntryHead),
]);
export type WorkThreadEntry = z.infer<typeof WorkThreadEntry>;

/**
 * Words of the person's under what a chat posted, which the app looked up where the chat said they stand: an entry of a
 * thread, or a message in a chat.
 */
export const WorkThreadQuote = z.strictObject({
  thread: WorkThreadId.optional(),
  entry: z.string().optional(),
  chat: ThreadId.optional(),
  /** The thread's or the chat's title; null when it has none, or is gone. */
  title: z.string().nullable(),
  at: z.number().nullable(),
  /** The question it answered. */
  question: z.string().optional(),
  /** The entry with the person's later answer to the same question. */
  later: z.string().optional(),
  /** Null: they are not kept any more. */
  words: z.string().nullable(),
});
export type WorkThreadQuote = z.infer<typeof WorkThreadQuote>;

/** A thread's quotes, by the entry they stand under. */
export const WorkThreadQuotes = z.record(z.string(), z.array(WorkThreadQuote));
export type WorkThreadQuotes = z.infer<typeof WorkThreadQuotes>;

/** A thread as the list shows it: folded from its entries. */
export const WorkThreadSummary = z.strictObject({
  id: WorkThreadId,
  title: Title,
  kind: WorkThreadKind,
  state: WorkThreadState,
  owner: ThreadId.nullable(),
  createdAt: z.number(),
  createdBy: WorkThreadAuthor,
  /** The latest entry's time: the list's order. */
  updatedAt: z.number(),
  /** The latest progress, null before any. */
  progress: WorkThreadProgress.nullable(),
  /** Questions with no answer yet: what waits on the person. */
  unanswered: z.number().int().min(0),
  links: z.array(WorkThreadLink),
  /** The latest entry that has words, cut short, for the row. */
  last: z.strictObject({ type: z.string(), text: z.string(), at: z.number() }).nullable(),
  entries: z.number().int().min(1),
  /**
   * The latest entry a chat or the app added that the person has not written (words, a question, progress, a link):
   * what can be new to them. Null before any; absent from an older server.
   */
  heardAt: z.number().nullable().optional(),
  /** When the person last read the thread, on any device (`seen`); absent before they did, or from an older server. */
  seenAt: z.number().optional(),
  /**
   * When the person pinned the thread, on any device (`setPinned`): a pinned thread stays at the top of its list, the
   * earliest pinned first. Absent while it is not pinned, or from an older server.
   */
  pinnedAt: z.number().optional(),
  /** The thread this one is a sub-thread of; null or absent (an older server): none. */
  parent: WorkThreadId.nullable().optional(),
  /** Its tags, in the order given; absent from an older server or before any. */
  tags: z.array(WorkThreadTag).optional(),
  /**
   * Who gave the thread its name: `first-words` while a thread the person opened from the box still carries the start
   * of their message (its chat names it when it takes it up), `person` once they named or renamed it (a chat then keeps
   * it), `chat` once a chat or a job named it. Absent from an older server.
   */
  named: z.enum(["first-words", "person", "chat"]).optional(),
});
export type WorkThreadSummary = z.infer<typeof WorkThreadSummary>;

/** Where a thread the person opens goes: the main chat, a chat they pick, or a new chat started for it in a folder. */
export const WorkThreadTarget = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("main") }),
  z.strictObject({ kind: z.literal("chat"), threadId: ThreadId }),
  z.strictObject({ kind: z.literal("new"), folder: FolderPath }),
]);
export type WorkThreadTarget = z.infer<typeof WorkThreadTarget>;

/** The day's briefing over every chat's threads, as the app wrote it at its hour. */
export const WorkBriefing = z.strictObject({
  at: z.number(),
  text: z.string().max(WORK_THREAD_TEXT_MAX),
});
export type WorkBriefing = z.infer<typeof WorkBriefing>;

const ById = { id: WorkThreadId };
/**
 * One post's id, the same each time the app sends it (`host.threads-send-once`): a link that died before the answer
 * leaves the app not knowing whether the post arrived, so it sends it again with the same id, and the server keeps it
 * once (a message posted three times over a cross-border link, 2026-12-20).
 */
const SendId = z.string().min(8).max(80);

/**
 * The list, the chat that takes a thread no chat owns (null: none set), the names of the chats that own threads, and
 * the day's briefing.
 */
export const WorkThreadList = z.strictObject({
  threads: z.array(WorkThreadSummary),
  mainChat: ThreadId.nullable(),
  /**
   * The name of each chat that owns a thread or shares one, as the chat list shows it (null before omp named it), and its
   * folder (where a thread's file links start; null when not known); absent from an older server.
   */
  chats: z
    .array(
      z.strictObject({
        threadId: ThreadId,
        title: z.string().max(WORK_THREAD_TITLE_MAX).nullable(),
        folder: FolderPath.nullable().optional(),
        /** Whose chat it is, for who asked (`harnesses` of the call); left out for omp's. */
        harness: HarnessId.optional(),
      }),
    )
    .optional(),
  /** The latest briefing (null before the first); absent from an older server. */
  briefing: WorkBriefing.nullable().optional(),
  /**
   * Asked with `closed: "recent"`: the closed threads left out of `threads`, by owning chat (null: no chat), so a page
   * still counts them and knows their ids (a thread's id in a reply opens it). Absent when every thread is listed.
   */
  left: z
    .array(z.strictObject({ owner: ThreadId.nullable(), ids: z.array(WorkThreadId) }))
    .optional(),
  /**
   * The titles of the threads in `left`, by id, when asked for (`names`): a thread's id in a reply stands there as its
   * name (`threadWords`).
   */
  names: z.record(z.string(), z.string().max(WORK_THREAD_TITLE_MAX)).optional(),
  /** What a page that keeps the list asks with next time (`since`); only in an answer to one that asked with it. */
  stamp: z.string().optional(),
  /**
   * Only what changed since the stamp asked with: `threads` holds the threads that changed, `briefing` is there when it
   * is new, `left` never; `chats` and `mainChat` are whole. Absent: the whole list.
   */
  since: z.literal("found").optional(),
});
export type WorkThreadList = z.infer<typeof WorkThreadList>;

/** How many threads with questions open a glance carries the questions of, newest first (the watch's and widget's). */
export const GLANCE_READS = 8;

/**
 * What the iPhone's widget and watch show, in one small answer (`host.threads-glance`): the open threads (no closed
 * ones, no briefing), and for the newest `GLANCE_READS` of those with questions open only their questions and what was
 * sent of them. Read as `list` plus a `read` of each such thread it was 39 MB a day, uncompressed, over a phone's
 * cross-border link (Dec 20).
 */
export const WorkThreadGlance = z.strictObject({
  list: WorkThreadList,
  reads: z.record(WorkThreadId, z.strictObject({ entries: z.array(WorkThreadEntry) })),
});
export type WorkThreadGlance = z.infer<typeof WorkThreadGlance>;

/** How much of a chat's words a waiting question carries. */
export const WAITING_WORDS_MAX = 2_000;

/**
 * A question of an open thread that waits on the person, with what it takes to answer it without opening the thread: the
 * phone shows them one at a time (`waiting`).
 */
export const WaitingQuestion = z.strictObject({
  thread: WorkThreadId,
  title: Title,
  /** The chat that asks (the main chat for a thread no chat owns), and its name as the chat list shows it. */
  chat: ThreadId.nullable(),
  chatTitle: z.string().max(WORK_THREAD_TITLE_MAX).nullable(),
  /** The `question` entry it was asked in, and when. */
  ask: z.string().min(1).max(64),
  askedAt: z.number(),
  question: WorkThreadQuestion,
  /**
   * The start of what its chat wrote in the thread together with a question that has no `context` of its own; absent:
   * nothing.
   */
  words: z.string().max(WAITING_WORDS_MAX).optional(),
  /** The person put it away until then (`putAway`): before, it does not count as waiting. */
  until: z.number().optional(),
});
export type WaitingQuestion = z.infer<typeof WaitingQuestion>;
export const WaitingQuestions = z.strictObject({ questions: z.array(WaitingQuestion) });
export type WaitingQuestions = z.infer<typeof WaitingQuestions>;

/**
 * What a question needs of the person. `decide`: a choice, an opinion or a yes or no they can give from what it says;
 * `tell`: something only they know; `do`: something they have to do first (run, test, sign in, plug in), so it cannot be
 * answered where it is read.
 */
export const WorkThreadQuestionType = z.enum(["decide", "tell", "do"]);
export type WorkThreadQuestionType = z.infer<typeof WorkThreadQuestionType>;

/**
 * The type of every question that waits on the person (with no answer, and not put away), by its thread, then by
 * `questionTypeKey`: a section of the status hub's scope `threads`, as `WORK_THREAD_ETAS_SECTION`
 * (`host.question-types`). A type this app does not know reads as one to answer: no question is left out for it.
 */
export const WORK_THREAD_QUESTION_TYPES_SECTION = "question-types";
export const WorkThreadQuestionTypes = z.record(
  z.string(),
  z.record(z.string(), WorkThreadQuestionType.catch("decide")),
);
export type WorkThreadQuestionTypes = z.infer<typeof WorkThreadQuestionTypes>;
/** A question in its thread: the `question` entry it was asked in, and its own id. */
export const questionTypeKey = (ask: string, question: string): string => `${ask}/${question}`;

/**
 * A question that goes ahead by itself: not answered by `at`, its chat goes on with `pick`, the option it recommended, and
 * `undo` says how that is taken back.
 */
export const WorkThreadQuestionClock = z.object({
  at: z.number(),
  pick: z.string(),
  undo: z.string(),
});
export type WorkThreadQuestionClock = z.infer<typeof WorkThreadQuestionClock>;
/** The clocks that run, by thread, then by `questionTypeKey`: a section as the types' (`host.question-clocks`). */
export const WORK_THREAD_QUESTION_CLOCKS_SECTION = "question-clocks";
export const WorkThreadQuestionClocks = z.record(
  z.string(),
  z.record(z.string(), WorkThreadQuestionClock),
);
export type WorkThreadQuestionClocks = z.infer<typeof WorkThreadQuestionClocks>;

/**
 * How the plan stands in a feature that one chat asked another for, which is built only after the person's yes: it `waits`
 * for it, they said `yes`, `answered` in words of their own, want `changes` first, or said `no`. `at`: when they answered,
 * or when the plan was posted while it waits.
 */
export const WorkThreadPlan = z.object({
  stands: z.enum(["waits", "yes", "answered", "changes", "no"]),
  at: z.number(),
});
export type WorkThreadPlan = z.infer<typeof WorkThreadPlan>;
/**
 * The plans by thread, of those that have one: a section of the status hub's scope `threads`, as
 * `WORK_THREAD_ETAS_SECTION`. One this app cannot read is left out.
 */
export const WORK_THREAD_PLANS_SECTION = "thread-plans";
export const WorkThreadPlans = z.record(z.string(), WorkThreadPlan.nullable().catch(null));
export type WorkThreadPlans = z.infer<typeof WorkThreadPlans>;

/**
 * When the person will have each open thread's work, by thread id: a section of the status hub's scopes `threads` and
 * `app` (for the apps from before the other), as a field of its own on a thread would make every app from before refuse
 * it. `was`: the time first promised, once it moved.
 */
export const WORK_THREAD_ETAS_SECTION = "thread-etas";
export const WorkThreadEtas = z.record(
  z.string(),
  z.object({ at: z.number(), was: z.number().optional() }),
);
export type WorkThreadEtas = z.infer<typeof WorkThreadEtas>;

/** The most chats a thread is shared with, the one that owns it aside. */
export const WORK_THREAD_SHARES_MAX = 3;
/**
 * The chats each shared thread is shared with (`with`, the one that owns it aside), and whose a step is, by its name: a
 * section of the status hub's scope `threads`, as `WORK_THREAD_ETAS_SECTION`. A shared thread stands in the Workbench of
 * each of its chats, each may post, ask and close there, and what one of them or the person writes reaches the others.
 */
export const WORK_THREAD_SHARES_SECTION = "thread-shares";
export const WorkThreadShares = z.record(
  z.string(),
  z.object({
    with: z.array(ThreadId),
    steps: z.record(z.string(), ThreadId).optional(),
  }),
);
export type WorkThreadShares = z.infer<typeof WorkThreadShares>;

/**
 * How long a closed thread stays in a `closed: "recent"` list after its last activity: a page's start reads open threads
 * and these, and the rest only when a view shows closed threads (303 closed threads were 208 KB of a 255 KB list).
 */
export const RECENT_CLOSED_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Workbench (`A0.threads`): the threads, and the person's side of them from any page: opening one for a chat, writing
 * in one, answering its questions, its state and owner. What the person writes or answers goes to the chat that owns
 * the thread at once, as a notice from the thread (`<app-notice source="thread">`), while a turn runs too; a chat
 * that cannot take it now gets it once it is free. Every device hears `changed`.
 */
export const WorkThreadsPort = definePort({
  name: "A0.threads",
  methods: {
    /**
     * The list; with `owner`, only that chat's threads (those shared with it too), its name, and no briefing (the lite
     * view's questions: every chat's threads were a quarter of what a lite panel downloaded at start, on a slow link).
     */
    list: {
      args: z.strictObject({
        owner: ThreadId.optional(),
        /**
         * "recent": open threads, closed ones active in the last `RECENT_CLOSED_MS`, and closed sub-threads or parents
         * of open ones; the other closed ones only by id in `left`. Absent: every thread.
         */
        closed: z.literal("recent").optional(),
        /** With `closed: "recent"`, not with `owner` (`host.thread-names`): also the titles of the threads in `left`. */
        names: z.literal(true).optional(),
        /**
         * The `stamp` of the list the page kept (`host.threads-since`): only what changed since is sent, while this run
         * of the server knows the stamp, else the whole list. Empty: none is kept yet, and the answer brings one. The
         * whole list was 28 KB, compressed, at every start and every return of the owner's phone (Dec 22). Not with
         * `owner`.
         */
        since: z.string().max(80).optional(),
        /** The answer names the harness of each of its chats (`host.harnesses`). */
        harnesses: z.boolean().optional(),
      }),
      result: WorkThreadList,
    },
    read: {
      args: z.strictObject({
        ...ById,
        /** How many of its entries the page holds (`host.thread-tails`): only those after them come, `from` that many. */
        have: z.int().min(0).optional(),
      }),
      result: z.strictObject({
        summary: WorkThreadSummary,
        entries: z.array(WorkThreadEntry),
        from: z.int().min(0).optional(),
      }),
    },
    /** The widget's and watch's view of every chat's Workbench (`WorkThreadGlance`). */
    glance: { args: z.strictObject({}), result: WorkThreadGlance },
    /**
     * One chat's open threads in full (those shared with it too), read once after the chat opened so any of them opens
     * at once (a page keeps them current from `changed`). `have`: the entry count of each thread the page kept already;
     * a thread with that count is left out (its entries did not change; the list carries its summary). Answered in
     * pieces, newest first (about 48 KB, at least one thread): `more` says some are left, asked for with the ones
     * received added to `have`, so the chat's own requests are not held behind one big answer on a slow link. With
     * `tails` (`host.thread-tails`) a thread brings only the entries after the ones in `have`, `from` that many, and
     * one too long for a piece of `piece` bytes goes on in the next: one new entry in a long thread brought all of it,
     * and a tapped file waited 4 s behind that (on a cross-border link, Dec 24).
     */
    readOpen: {
      args: z.strictObject({
        owner: ThreadId,
        have: z.record(WorkThreadId, z.int().min(0)).optional(),
        tails: z.boolean().optional(),
        piece: z.int().min(1_024).max(1_048_576).optional(),
      }),
      result: z.strictObject({
        threads: z.array(
          z.strictObject({
            summary: WorkThreadSummary,
            entries: z.array(WorkThreadEntry),
            from: z.int().min(0).optional(),
          }),
        ),
        more: z.boolean().optional(),
      }),
    },
    /** Opens a thread and hands its first text, and the images sent with it, to the chat it goes to. */
    open: {
      args: z.strictObject({
        title: Title,
        kind: WorkThreadKind,
        text: FirstText,
        to: WorkThreadTarget,
        images: Uploads,
        /** The title is the start of the message (the box): the chat that takes the thread names it. */
        fromMessage: z.boolean().optional(),
        sendId: SendId.optional(),
      }),
      result: WorkThreadSummary,
    },
    /** The person writes in a thread (words, images or both): kept, and sent to its chat. */
    message: {
      args: z.strictObject({
        ...ById,
        text: FirstText,
        images: Uploads,
        sendId: SendId.optional(),
      }),
      result: WorkThreadSummary,
    },
    /** One image a message carried (its entry's `images`), for the page to show. */
    image: {
      args: z.strictObject({ ...ById, name: WorkThreadImage.shape.name }),
      result: z.strictObject({ data: z.string(), mimeType: ImageType }),
    },
    /**
     * Answers one question of an ask (or skips it); once every question of the ask has one, the answers go to the
     * chat together. An answer not sent yet can be changed.
     */
    answer: {
      args: z.strictObject({
        ...ById,
        ask: z.string().min(1).max(64),
        questionId: z.string().min(1).max(64),
        answer: WorkThreadAnswer,
      }),
      result: WorkThreadSummary,
    },
    /**
     * Every question that waits on the person, in every chat's threads, and those they put away: the thread asked in last
     * first, each thread's own in the order they were asked. The threads' other entries stay on the server.
     */
    waiting: {
      args: z.strictObject({}),
      result: WaitingQuestions,
      capability: "host.threads-waiting",
    },
    /**
     * The person puts a question away until a time (null: it waits again now), on every device: until then it does not
     * count as waiting (`unanswered`), and it can still be answered. Then the person is told that it is back. Its chat
     * is not told.
     */
    putAway: {
      args: z.strictObject({
        ...ById,
        ask: z.string().min(1).max(64),
        questionId: z.string().min(1).max(64),
        until: z.number().nullable(),
      }),
      result: WorkThreadSummary,
      capability: "host.threads-waiting",
    },
    /** The person says what a question needs of them (`WorkThreadQuestionType`): their word stays over its chat's. */
    setQuestionType: {
      args: z.strictObject({
        ...ById,
        ask: z.string().min(1).max(64),
        questionId: z.string().min(1).max(64),
        type: WorkThreadQuestionType,
      }),
      result: WorkThreadSummary,
      capability: "host.question-types",
    },
    /** The person wants to answer a question themselves: it does not go ahead by itself (`WorkThreadQuestionClock`). */
    stopQuestionClock: {
      args: z.strictObject({
        ...ById,
        ask: z.string().min(1).max(64),
        questionId: z.string().min(1).max(64),
      }),
      result: WorkThreadSummary,
      capability: "host.question-clocks",
    },
    /** Sends the ask's answers ready so far, without waiting for the rest. */
    sendAnswers: {
      args: z.strictObject({ ...ById, ask: z.string().min(1).max(64) }),
      result: WorkThreadSummary,
    },
    /**
     * The person's own words under what chats posted, in one thread or in a chat's open ones (those `readOpen` reads
     * ahead): each thread that has any. Beside the threads and not in their entries, which an app from before reads too.
     */
    quotes: {
      args: z.union([z.strictObject(ById), z.strictObject({ owner: ThreadId })]),
      result: z.strictObject({ threads: z.record(WorkThreadId, WorkThreadQuotes) }),
      capability: "host.quotes",
    },
    setState: {
      args: z.strictObject({ ...ById, state: WorkThreadState }),
      result: WorkThreadSummary,
    },
    /** The person gives the thread its kind (an unsorted one, or one a chat sorted otherwise); its chat is told. */
    setKind: {
      args: z.strictObject({ ...ById, kind: WorkThreadSortedKind }),
      result: WorkThreadSummary,
    },
    /** The person renames the thread; it keeps that name (its chat no longer renames it) and its chat is told. */
    setTitle: {
      args: z.strictObject({ ...ById, title: Title }),
      result: WorkThreadSummary,
    },
    /** The person sets the thread's tags, the whole set; its chat is not told (tags are for finding, not for work). */
    setTags: {
      args: z.strictObject({ ...ById, tags: WorkThreadTags }),
      result: WorkThreadSummary,
    },
    /**
     * The threads whose title, tags or any entry's words hold every word of `query` (case aside), newest first; the page
     * filters by kind, state, tag and owner itself.
     */
    search: {
      args: z.strictObject({ query: z.string().trim().min(1).max(200) }),
      result: z.strictObject({ ids: z.array(WorkThreadId) }),
    },
    /** Hands the thread to another chat (null: the main chat takes it). */
    setOwner: {
      args: z.strictObject({ ...ById, owner: ThreadId.nullable() }),
      result: WorkThreadSummary,
    },
    /** Shares the thread with one more chat (`on`), or takes that chat off it again (`WorkThreadShares`); it is told. */
    share: {
      args: z.strictObject({ ...ById, chat: ThreadId, on: z.boolean() }),
      result: WorkThreadSummary,
      capability: "host.threads-shared",
    },
    /**
     * The person read the thread up to `at` (the newest entry their page showed): it is no longer new to them, on any
     * device. A time before the one kept changes nothing.
     */
    seen: { args: z.strictObject({ ...ById, at: z.number() }), result: WorkThreadSummary },
    /** The person pins the thread to the top of its list, or unpins it; on every device. Its chat is not told. */
    setPinned: {
      args: z.strictObject({ ...ById, pinned: z.boolean() }),
      result: WorkThreadSummary,
    },
    setMainChat: { args: z.strictObject({ threadId: ThreadId.nullable() }), result: z.null() },
  },
  events: {
    /**
     * A thread changed (null: the main chat did), from any device or chat. `summary` is the thread as it is now, so a
     * page updates its list without reading it again, and reads the thread only when entries were added (its count
     * moved: a `seen` adds none); absent for the main chat and from an older server. `entry`: the entry the change added,
     * so a page that holds the thread appends it instead of reading the thread again; absent when quotes stand under it
     * (`quotes`), which come with a read.
     */
    changed: {
      payload: z.strictObject({
        id: WorkThreadId.nullable(),
        at: z.number(),
        summary: WorkThreadSummary.optional(),
        entry: WorkThreadEntry.optional(),
      }),
    },
  },
});
export type WorkThreadsPort = typeof WorkThreadsPort;
export type WorkThreadsClient = PortClient<WorkThreadsPort>;
export type WorkThreadsHandlers<Context> = PortHandlers<WorkThreadsPort, Context>;
