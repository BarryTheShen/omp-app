import type { ThreadId, WorkBriefing, WorkThreadId, WorkThreadSummary } from "@omp-app/contracts";
import type { PutAway } from "./put-away";
import type { QuestionTypes } from "./question-types";
import type { WorkThreadStore } from "./store";

/** The hour of the day the briefing is written, in the server's own time. */
export const BRIEFING_HOUR = 9;
const DAY_MS = 86_400_000;

/** The next `hour`:00 in the server's own time strictly after `now` (epoch ms); daylight saving is the clock's. */
export function nextBriefingAt(now: number, hour: number = BRIEFING_HOUR): number {
  const at = new Date(now);
  at.setHours(hour, 0, 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}

/** The latest `hour`:00 at or before `now`, in the server's own time. */
export function lastBriefingAt(now: number, hour: number = BRIEFING_HOUR): number {
  const at = new Date(now);
  at.setHours(hour, 0, 0, 0);
  if (at.getTime() > now) at.setDate(at.getDate() - 1);
  return at.getTime();
}

/** A chat's name as the chat list shows it; null before omp named it. */
export type ChatTitleOf = (threadId: ThreadId) => Promise<string | null>;

/**
 * The link the apps open as the thread (`omp-thread:<id>`). Brackets and backslashes in its title are written as HTML
 * entities: a backslash before a bracket would make the app's Markdown read `\[…\]` as a formula.
 */
export function threadLink(thread: Pick<WorkThreadSummary, "id" | "title">): string {
  const title = thread.title.replace(/[[\]\\]/g, (char) => `&#${char.charCodeAt(0)};`);
  return `[${title}](omp-thread:${thread.id})`;
}

/** At most this many threads a tier lists; the rest are counted. Threads waiting on the person are all listed. */
const SHOWN = 5;
/** And of the threads whose questions are set aside, which are named nowhere else. */
const SHOWN_ASIDE = 12;

/** The threads whose questions no longer count as waiting (`set-aside.ts`). */
export type SetAside = () => Promise<ReadonlySet<WorkThreadId>>;

/**
 * The headers of a thread's questions with no answer yet (the question itself when it has none), oldest first; not the
 * ones the person put away. Apart: what they have to do themselves before they can answer (`QuestionTypes`).
 */
function openQuestions(
  store: WorkThreadStore,
  thread: WorkThreadSummary,
  away: PutAway | undefined,
  types: QuestionTypes | undefined,
): { readonly answer: readonly string[]; readonly toDo: readonly string[] } {
  const answer: string[] = [];
  const toDo: string[] = [];
  for (const { ask, question } of store.unansweredOf(thread.id)) {
    if (away?.until(thread.id, ask, question.id) !== undefined) continue;
    const list = types?.of(thread.id, ask, question) === "do" ? toDo : answer;
    list.push(question.header ?? question.question);
  }
  return { answer, toDo };
}

const more = (count: number): string[] =>
  count > 0 ? [`- … and ${count} more, in Workbench`] : [];

/**
 * Writes the day's briefing over every chat's threads, for the dashboard, in tiers, each thread once in its highest:
 * a focus line with the counts; what needs the person (open threads with questions, each question's header), and apart
 * what they have to do themselves; what is in progress (open and moved in the 24 hours before `now`, with its step bar);
 * what was done since yesterday (closed in those hours, titles only); how many open threads have been quiet longer; and
 * the ones whose questions were set
 * aside. Every title links to its thread (`omp-thread:<id>`). Nothing when the day's is written already (a restart after 09:00), so a day has one. Answers
 * it, or null when there was nothing to write.
 */
export async function writeBriefing(
  store: WorkThreadStore,
  now: number,
  titleOf?: ChatTitleOf,
  setAside?: SetAside,
  away?: PutAway,
  types?: QuestionTypes,
): Promise<WorkBriefing | null> {
  /** A thread waits on the person while it is open and holds questions with no answer that they did not put away. */
  const questionsIn = (thread: WorkThreadSummary): number =>
    away?.waitingIn(thread) ?? thread.unanswered;
  const waitsOnYou = (thread: WorkThreadSummary): boolean =>
    thread.state === "open" && questionsIn(thread) > 0;
  const kept = store.briefing();
  if (kept !== null && kept.at >= lastBriefingAt(now)) return null;
  // Briefing threads are from the releases that wrote the briefing into a thread.
  const threads = store.list().filter((summary) => summary.kind !== "briefing");
  const owners = [
    ...new Set(threads.flatMap((thread) => (thread.owner === null ? [] : [thread.owner]))),
  ];
  const chats = new Map<ThreadId, string>();
  if (titleOf !== undefined)
    for (const owner of owners) {
      const title = await titleOf(owner).catch(() => null);
      if (title !== null) chats.set(owner, title.slice(0, 80));
    }
  const chatOf = (thread: WorkThreadSummary): string =>
    thread.owner === null ? "" : ` · ${chats.get(thread.owner) ?? "a chat"}`;
  const recent = (thread: WorkThreadSummary): boolean => thread.updatedAt > now - DAY_MS;
  const asideIds = await setAside?.();
  const aside = threads.filter((thread) => asideIds?.has(thread.id) === true);
  const needs = threads.filter((thread) => waitsOnYou(thread) && !aside.includes(thread));
  const open = threads.filter((thread) => thread.state === "open" && !waitsOnYou(thread));
  const going = open.filter(recent);
  const quiet = open.filter((thread) => !recent(thread));
  const done = threads.filter((thread) => thread.state === "closed" && recent(thread));
  const asked = needs.map((thread) => ({ thread, ...openQuestions(store, thread, away, types) }));
  const questions = asked.reduce((sum, { answer }) => sum + answer.length, 0);
  const things = asked.reduce((sum, { toDo }) => sum + toDo.length, 0);

  const day = new Intl.DateTimeFormat("en", {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(now);
  const counts = [
    [questions, `question${questions === 1 ? "" : "s"} for you`],
    [things, `thing${things === 1 ? "" : "s"} to do yourself`],
    [going.length, "in progress"],
    [done.length, "done since yesterday"],
    [quiet.length, "quiet"],
  ] as const;
  // The text stands all day: "0 questions for you" would stand there beside the first one asked after it was written.
  const focus = counts
    .flatMap(([count, of]) => (count === 0 ? [] : [`${count} ${of}`]))
    .join(" · ");
  const parts = [`**${day}:** ${focus === "" ? "nothing new" : focus}.`];
  for (const [title, of] of [
    ["Needs you", "answer"],
    ["To do yourself", "toDo"],
  ] as const) {
    const rows = asked.filter((each) => each[of].length > 0);
    if (rows.length > 0)
      parts.push(
        [
          `**${title}**`,
          ...rows.map(
            (each) => `- ${threadLink(each.thread)}${chatOf(each.thread)} — ${each[of].join(", ")}`,
          ),
        ].join("\n"),
      );
  }
  if (going.length > 0)
    parts.push(
      [
        "**In progress**",
        ...going.slice(0, SHOWN).map((thread) => {
          const progress = thread.progress;
          const next = progress?.steps?.[progress.done];
          const bar =
            progress === null
              ? ""
              : ` · ${progress.done}/${progress.total}${next === undefined ? "" : ` ${next}`}`;
          return `- ${threadLink(thread)}${chatOf(thread)}${bar}`;
        }),
        ...more(going.length - SHOWN),
      ].join("\n"),
    );
  if (done.length > 0)
    parts.push(
      [
        "**Done since yesterday**",
        [
          ...done.slice(0, SHOWN).map(threadLink),
          ...(done.length > SHOWN ? [`and ${done.length - SHOWN} more`] : []),
        ].join(" · "),
      ].join("\n"),
    );
  if (quiet.length > 0)
    parts.push(
      `**Quiet:** ${quiet.length} open thread${quiet.length === 1 ? "" : "s"} with no change for over a day, in Workbench.`,
    );
  if (aside.length > 0) {
    const old = aside.reduce((sum, thread) => sum + thread.unanswered, 0);
    parts.push(
      [
        `**Set aside:** ${old} question${old === 1 ? "" : "s"} with nothing new in the thread or its chat for 3 days. They can still be answered, and wait on you again once you write there.`,
        [
          ...aside.slice(0, SHOWN_ASIDE).map(threadLink),
          ...(aside.length > SHOWN_ASIDE ? [`and ${aside.length - SHOWN_ASIDE} more`] : []),
        ].join(" · "),
      ].join("\n"),
    );
  }
  const text = parts.join("\n\n").slice(0, 20_000);
  const briefing = { at: now, text };
  await store.setBriefing(briefing);
  return briefing;
}

export interface BriefingSchedule {
  readonly store: WorkThreadStore;
  readonly titleOf?: ChatTitleOf;
  readonly setAside?: SetAside;
  readonly away?: PutAway;
  readonly types?: QuestionTypes;
  /** Told after each briefing is written, so every device reads it. */
  readonly onWritten?: (briefing: WorkBriefing) => void;
  readonly now?: () => number;
  readonly onProblem?: (problem: string) => void;
}

/**
 * The briefing each day at 09:00, the server's time, for the dashboard. A start after the day's 09:00 with none written
 * yet writes it at once. Stops when the answer is called.
 */
export function startBriefings(schedule: BriefingSchedule): () => void {
  const now = schedule.now ?? Date.now;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const run = async (): Promise<void> => {
    const { store, titleOf, setAside, away, types } = schedule;
    const written = await writeBriefing(store, now(), titleOf, setAside, away, types);
    if (written !== null) schedule.onWritten?.(written);
  };
  const plan = (): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      run()
        .catch((error: unknown) =>
          schedule.onProblem?.(error instanceof Error ? error.message : String(error)),
        )
        .finally(plan);
    }, nextBriefingAt(now()) - now());
  };
  // Today's, if the server was down at 09:00 (writeBriefing skips a day that has one).
  run()
    .catch((error: unknown) =>
      schedule.onProblem?.(error instanceof Error ? error.message : String(error)),
    )
    .finally(plan);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
