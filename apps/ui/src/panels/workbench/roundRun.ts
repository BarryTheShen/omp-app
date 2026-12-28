/**
 * Runs a round of questions (`round.ts`) against the server: an answer can be taken back for a few seconds and goes
 * after them, or as soon as the person goes on; what was written and not sent is kept where the thread's own card keeps
 * it (`keptForms.ts`). No DOM: the phone's screen draws it.
 */
import type { AppClient } from "@omp-app/client";
import {
  ChatSessionPort,
  type WorkDraftKey,
  type WorkThreadAnswer,
  type WorkThreadQuestionType,
  WorkThreadsPort,
} from "@omp-app/contracts";
import type { HostDialogAnswer } from "@omp-app/contracts/chat-host";
import { timedSend } from "../../perf/sends";
import { changeKept, readKept } from "./kept";
import { type Draft, keptDrafts, NO_DRAFTS, withoutAnswers } from "./keptForms";
import { begunWith } from "./questionClocks";
import { setQuestionType } from "./questionTypes";
import {
  beginRound,
  type DoneThread,
  EMPTY_DRAFT,
  follow,
  type Given,
  give,
  type OmpItem,
  ompAnswered,
  type Round,
  type RoundItem,
  refuse,
  sent,
  setDraft,
  type ThreadItem,
  takeBack,
  toTheEnd,
  worthKeeping,
  writtenFor,
} from "./round";

/** How long an answer can be taken back; it goes to the server then. */
export const TAKE_BACK_MS = 5_000;

const ON_THE_WAY = new WeakMap<AppClient, Set<string>>();
/** The questions whose answer this page is sending: a round left and opened again at once does not ask them again. */
function onTheWay(client: AppClient): Set<string> {
  const keys = ON_THE_WAY.get(client) ?? new Set<string>();
  ON_THE_WAY.set(client, keys);
  return keys;
}

const keptAt = ({ asked }: ThreadItem): WorkDraftKey => `answers:${asked.thread}:${asked.ask}`;
const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export class RoundRun {
  /** Null until the questions are read. */
  #round: Round | null = null;
  readonly #listeners = new Set<() => void>();
  readonly #client: AppClient;
  readonly #onLost: (reason: string) => void;
  #holding: ReturnType<typeof setTimeout> | undefined;
  #telling: ReturnType<typeof setTimeout> | undefined;
  /** omp's questions whose own card is sending their answer. */
  readonly #answering = new Set<string>();
  /** The questions whose kept draft was read, and those that have one kept. */
  readonly #read = new Map<string, Promise<void>>();
  readonly #kept = new Set<string>();
  #closed = false;
  #lookedAway = false;
  /** The questions that wait, as heard last. */
  #items: readonly RoundItem[] = [];
  #waiting(): readonly RoundItem[] {
    const going = onTheWay(this.#client);
    return going.size === 0 ? this.#items : this.#items.filter(({ key }) => !going.has(key));
  }

  /** `onLost`: an answer did not go through after the round was left. */
  constructor(client: AppClient, onLost: (reason: string) => void) {
    this.#client = client;
    this.#onLost = onLost;
  }

  readonly getSnapshot = (): Round | null => this.#round;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** The questions that wait, as they are now: the first call begins the round. */
  heard(items: readonly RoundItem[]): void {
    this.#items = items;
    const round = this.#round;
    const now = Date.now();
    const waiting = this.#waiting();
    this.#set(
      round === null ? beginRound(waiting, now) : follow(round, waiting, this.#answering, now),
    );
  }

  answer(answer: WorkThreadAnswer): void {
    this.#give({ kind: "answer", answer });
  }
  skip(): void {
    this.answer({ picked: [], skipped: true });
  }
  putAway(until: number): void {
    this.#give({ kind: "away", until });
  }
  /**
   * The question on the screen needs something else of the person than its chat said. `stays`: this round asks that kind
   * too, and the change goes at once; else it leaves, and can be taken back as an answer can.
   */
  async move(type: WorkThreadQuestionType, stays: boolean): Promise<void> {
    const item = this.#round?.left[0];
    if (item?.kind !== "thread" || item.type === type) return;
    if (stays) await this.#move(item, type);
    else this.#give({ kind: "moved", type });
  }
  #move({ asked }: ThreadItem, type: WorkThreadQuestionType): Promise<unknown> {
    const { thread, ask, question } = asked;
    return setQuestionType(this.#client, { thread, ask, question: question.id }, type);
  }
  #give(given: Given): void {
    this.#sendHeld();
    this.#begun();
    this.#change((round) => give(round, given, Date.now()));
    if (this.#round?.held != null) this.#holding = setTimeout(this.#sendHeld, TAKE_BACK_MS);
  }

  toTheEnd(): void {
    this.#change(toTheEnd);
  }

  takeBack(): void {
    clearTimeout(this.#holding);
    this.#change(takeBack);
  }

  /** The person began with a question: the one on the screen, or the one their words were said for. */
  #begun(item = this.#round?.left[0]): void {
    if (item?.kind !== "thread") return;
    const { thread, ask, question } = item.asked;
    begunWith(this.#client, { thread, ask, question: question.id }, item.clock);
  }

  change(draft: Draft): void {
    this.#begun();
    this.#change((round) => {
      const item = round.left[0];
      return item === undefined ? round : setDraft(round, item.key, draft);
    });
  }

  /** Words said for a question, which come seconds after: false when it has its answer by then. */
  addWords(item: ThreadItem, add: (draft: Draft) => Draft): boolean {
    const round = this.#round;
    if (round === null || !round.left.some(({ key }) => key === item.key)) return false;
    this.#begun(round.left.find(({ key }) => key === item.key));
    this.#set(setDraft(round, item.key, add(round.drafts[item.key] ?? EMPTY_DRAFT)));
    if (this.#closed) this.#keepDrafts();
    return true;
  }

  /** The answer omp's own card gives; it throws when omp did not take it, and the card says so. */
  async answerOmp(item: OmpItem, id: string, answer: HostDialogAnswer): Promise<void> {
    this.#sendHeld();
    this.#answering.add(item.key);
    try {
      await this.#client.port(ChatSessionPort).answer({ threadId: item.chat, id, answer });
      this.#change((round) => ompAnswered(round, item.key, Date.now()));
    } finally {
      this.#answering.delete(item.key);
    }
  }

  /** The person looks away (a thread opened over it, another app): the held answer goes, and what is written is kept. */
  lookAway(): void {
    this.#lookedAway = true;
    this.#sendHeld();
    this.#keepDrafts();
  }
  /** Back from a thread, where the same question's card may have gone on with what was written. */
  lookBack(): void {
    if (!this.#lookedAway) return;
    this.#lookedAway = false;
    this.#read.clear();
    this.#change((round) => ({ ...round, drafts: {} }));
  }
  close(): void {
    this.lookAway();
    this.#closed = true;
    clearTimeout(this.#telling);
  }

  readonly #sendHeld = (): void => {
    clearTimeout(this.#holding);
    const held = this.#round?.held;
    if (held == null) return;
    this.#change(sent);
    const { asked, key } = held.item;
    const { given } = held;
    // Until the server has it, what was written is kept here: an app ended on the way took the words along, and the
    // question came back empty.
    const written = writtenFor(held);
    if (written !== null) this.#keep(held.item, written);
    const port = this.#client.port(WorkThreadsPort);
    const at = { id: asked.thread, ask: asked.ask, questionId: asked.question.id };
    const going =
      given.kind === "answer"
        ? timedSend(this.#client, "workbench answer", port.answer({ ...at, answer: given.answer }))
        : given.kind === "moved"
          ? timedSend(this.#client, "question moved", this.#move(held.item, given.type))
          : timedSend(
              this.#client,
              "question put away",
              port.putAway({ ...at, until: given.until }),
            );
    const keys = onTheWay(this.#client);
    keys.add(key);
    going.then(
      () => {
        keys.delete(key);
        // Half an answer is there when the question is back.
        if (given.kind === "answer") void this.#forget(held.item);
      },
      (failure: unknown) => {
        keys.delete(key);
        void this.#refused(held, say(failure));
      },
    );
  };

  async #refused(done: DoneThread, reason: string): Promise<void> {
    if (!(await this.#waits(done.item))) return;
    this.#change((round) => refuse(round, done, reason));
    if (!this.#closed) return;
    this.#keepDrafts();
    this.#onLost(reason);
  }

  /** Whether the question still waits: one answered or closed elsewhere meanwhile took no answer, and needs none. */
  async #waits({ asked }: ThreadItem): Promise<boolean> {
    try {
      const { questions } = await this.#client.port(WorkThreadsPort).waiting({});
      return questions.some(
        (each) =>
          each.thread === asked.thread &&
          each.ask === asked.ask &&
          each.question.id === asked.question.id,
      );
    } catch {
      return true;
    }
  }

  /** Reads what was kept of the question on the screen, once. */
  #readKept(item: ThreadItem): void {
    if (this.#read.has(item.key)) return;
    const { question } = item.asked;
    let shown: Draft | undefined;
    const reading = readKept(this.#client, keptAt(item), (held) => {
      const draft = this.#drafts(held)[question.id];
      if (draft !== undefined) this.#kept.add(item.key);
      const round = this.#round;
      // What was picked or written since wins.
      if (round === null || round.drafts[item.key] !== shown) return;
      if (!round.left.some(({ key }) => key === item.key)) return;
      if (draft === undefined ? shown === undefined : !worthKeeping(draft, question)) return;
      shown = draft ?? EMPTY_DRAFT;
      this.#set(setDraft(round, item.key, shown));
    });
    this.#read.set(
      item.key,
      reading.catch(() => undefined),
    );
  }
  #drafts(held: string): Readonly<Record<string, Draft>> {
    try {
      return (held === "" ? null : keptDrafts(JSON.parse(held))) ?? NO_DRAFTS;
    } catch {
      return NO_DRAFTS;
    }
  }
  /** Keeps what is written and not sent, as the thread's own card does. */
  #keepDrafts(): void {
    const round = this.#round;
    for (const item of round?.left ?? []) {
      const draft = round?.drafts[item.key];
      if (item.kind === "thread" && draft !== undefined) this.#keep(item, draft);
    }
  }
  #keep(item: ThreadItem, draft: Draft): void {
    const { question } = item.asked;
    if (!worthKeeping(draft, question) && !this.#kept.has(item.key)) return;
    this.#kept.add(item.key);
    void changeKept(this.#client, keptAt(item), (held) =>
      JSON.stringify({ ...this.#drafts(held), [question.id]: draft }),
    );
  }
  /** The answer is with the server: what was kept of it goes. */
  async #forget(item: ThreadItem): Promise<void> {
    await this.#read.get(item.key);
    if (!this.#kept.delete(item.key)) return;
    await changeKept(this.#client, keptAt(item), (held) => {
      const left = withoutAnswers(this.#drafts(held), [item.asked.question.id]);
      return left === null ? "" : JSON.stringify(left);
    });
  }

  #change(next: (round: Round) => Round): void {
    const round = this.#round;
    if (round === null) return;
    const changed = next(round);
    // One came back from the end: what was asked while the end showed is behind it.
    const goesOn = round.endedAt !== null && changed.endedAt === null;
    this.#set(goesOn ? follow(changed, this.#waiting(), this.#answering, Date.now()) : changed);
  }
  #set(round: Round): void {
    if (round === this.#round) return;
    const was = this.#round;
    this.#round = round;
    for (const listener of [...this.#listeners]) listener();
    if (round.elsewhere && was?.elsewhere !== true) {
      clearTimeout(this.#telling);
      this.#telling = setTimeout(
        () => this.#change((now) => ({ ...now, elsewhere: false })),
        TAKE_BACK_MS,
      );
    }
    const item = round.left[0];
    if (item?.kind === "thread" && !this.#closed) this.#readKept(item);
  }
}
