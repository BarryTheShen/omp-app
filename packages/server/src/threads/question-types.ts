import { join } from "node:path";
import {
  questionTypeKey,
  WorkThreadId,
  type WorkThreadQuestion,
  WorkThreadQuestionType,
  type WorkThreadQuestionTypes,
} from "@omp-app/contracts";
import { z } from "zod";
import { readKeptEntries, writeFileAtomic } from "../modules/A1/fs";
import type { PutAway } from "./put-away";
import type { WorkThreadStore } from "./store";

/**
 * What each question of a thread needs of the person (`WorkThreadQuestionType`), so the ones they have to do something
 * for are not among those they can answer on the way. The chat that asks says it, and the person can change it: their
 * word stays. Kept beside the threads, not in their timelines: a question with a field of its own makes an app from
 * before refuse the thread.
 */
const FILE = "question-types.json";

const Typed = z.object({
  thread: WorkThreadId,
  ask: z.string(),
  question: z.string(),
  type: WorkThreadQuestionType,
  /** The person's own word: the chat does not change it any more. */
  person: z.literal(true).optional(),
});
type Typed = z.infer<typeof Typed>;

/** What takes a person's hands, or takes them elsewhere. */
const DEED =
  "(?:run|paste|plug|unplug|connect|install|reinstall|sign in|log in|scan|reboot|restart|press|tap|click|open|check|try|test|look|call|ask|send|upload|download|turn (?:on|off)|switch|move|copy|charge|finish|start|update|enter)";
const DEEDS = [
  // "Run this on your laptop." "Please check the panel."
  new RegExp(`(?:^|[.!?:]\\s+)(?:please\\s+)?(?:now\\s+)?${DEED}\\b`, "i"),
  // "Can you switch it on?" "When can you plug the cable in?"
  new RegExp(`\\b(?:can|could|would) you (?:please |also |quickly )?${DEED}\\b`, "i"),
  // "What does it say after you paste this?"
  new RegExp(`\\b(?:after|once|when) you(?:'ve| have)? ${DEED}`, "i"),
  // "Does it work on your iPad?"
  /^(?:does|do|did|is|are)\b.*\b(?:on|in) your (?:\w+ )?(?:phone|iphone|ipad|laptop|computer|mac|watch|browser)\b/i,
];

/** The type a question's own words suggest, for one that was asked without (a chat of the version before). */
export function guessedType({
  question,
  options,
}: Pick<WorkThreadQuestion, "question" | "options">): WorkThreadQuestionType {
  if (DEEDS.some((deed) => deed.test(question))) return "do";
  return options.length === 0 ? "tell" : "decide";
}

export class QuestionTypes {
  readonly #store: WorkThreadStore;
  readonly #away: PutAway | undefined;
  readonly #stops: readonly (() => void)[];
  readonly #listeners = new Set<() => void>();
  #typed: readonly Typed[] = [];
  /** What this version cannot read of the file: written back as it was. */
  #unread: readonly unknown[] = [];
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(store: WorkThreadStore, away: PutAway | undefined) {
    this.#store = store;
    this.#away = away;
    const stopThreads = store.subscribe(({ id }, entry) => {
      // Answered: it needs nothing any more.
      if (entry?.type === "answer")
        this.#keep(
          this.#typed.filter((each) => !isOf(each, id, entry.ask, entry.questionId)),
        ).catch(() => undefined);
      if (entry?.type === "answer" || entry?.type === "question" || entry?.type === "state")
        this.#changed();
    });
    this.#stops = [stopThreads, ...(away === undefined ? [] : [away.subscribe(this.#changed)])];
  }

  /**
   * What is kept in the threads' folder; a type it cannot read is guessed, and stays in the file. `away`: the
   * questions the person put away do not wait (`waiting`).
   */
  static async open(store: WorkThreadStore, away?: PutAway): Promise<QuestionTypes> {
    const types = new QuestionTypes(store, away);
    const kept = await readKeptEntries(join(store.folder, FILE), "list", Typed);
    types.#typed = kept?.read.map(([, each]) => each) ?? [];
    types.#unread = kept?.unread.map(([, each]) => each) ?? [];
    return types;
  }

  close(): void {
    for (const stop of this.#stops) stop();
    this.#listeners.clear();
  }

  /** `changed`: a question has another type, or another question waits. */
  subscribe(changed: () => void): () => void {
    this.#listeners.add(changed);
    return () => void this.#listeners.delete(changed);
  }

  of(thread: WorkThreadId, ask: string, question: WorkThreadQuestion): WorkThreadQuestionType {
    return (
      this.#typed.find((each) => isOf(each, thread, ask, question.id))?.type ??
      guessedType(question)
    );
  }

  /** The questions of a thread that wait on the person: with no answer, and not put away. */
  waiting(thread: WorkThreadId): readonly {
    readonly ask: string;
    readonly question: WorkThreadQuestion;
    readonly type: WorkThreadQuestionType;
  }[] {
    return this.#store
      .unansweredOf(thread)
      .filter(({ ask, question }) => this.#away?.until(thread, ask, question.id) === undefined)
      .map(({ ask, question }) => ({ ask, question, type: this.of(thread, ask, question) }));
  }

  /** The questions that wait in the open threads, for the apps. */
  all(): WorkThreadQuestionTypes {
    const types: WorkThreadQuestionTypes = {};
    for (const { id, state, unanswered } of this.#store.list()) {
      if (state !== "open" || unanswered === 0) continue;
      const waiting = this.waiting(id);
      if (waiting.length > 0)
        types[id] = Object.fromEntries(
          waiting.map(({ ask, question, type }) => [questionTypeKey(ask, question.id), type]),
        );
    }
    return types;
  }

  /** The chat that asked said what its questions need. */
  async said(
    thread: WorkThreadId,
    ask: string,
    types: ReadonlyMap<string, WorkThreadQuestionType>,
  ): Promise<void> {
    const kept = this.#typed.filter(
      (each) => each.person === true || !(each.thread === thread && each.ask === ask),
    );
    const news = [...types].flatMap(([question, type]) =>
      kept.some((each) => isOf(each, thread, ask, question))
        ? []
        : [{ thread, ask, question, type }],
    );
    await this.#keep([...kept, ...news]);
    this.#changed();
  }

  /** The person says it. */
  async set(
    thread: WorkThreadId,
    ask: string,
    question: string,
    type: WorkThreadQuestionType,
  ): Promise<void> {
    const others = this.#typed.filter((each) => !isOf(each, thread, ask, question));
    await this.#keep([...others, { thread, ask, question, type, person: true }]);
    this.#changed();
  }

  readonly #changed = (): void => {
    for (const listener of [...this.#listeners]) listener();
  };

  /** One write after another, each the newest state. */
  #keep(typed: readonly Typed[]): Promise<unknown> {
    if (typed.length === this.#typed.length && typed.every((each, at) => each === this.#typed[at]))
      return Promise.resolve();
    this.#typed = typed;
    this.#writing = this.#writing
      .catch(() => undefined)
      .then(() =>
        writeFileAtomic(
          join(this.#store.folder, FILE),
          `${JSON.stringify([...this.#typed, ...this.#unread])}\n`,
        ),
      );
    return this.#writing;
  }
}

const isOf = (each: Typed, thread: WorkThreadId, ask: string, question: string): boolean =>
  each.thread === thread && each.ask === ask && each.question === question;
