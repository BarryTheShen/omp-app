/**
 * Runs a round of questions (`round.ts`) against the server: an answer can be taken back for a few seconds and goes
 * after them, or as soon as the person goes on; what was written and not sent is kept where the thread's own card keeps
 * it (`keptForms.ts`). No DOM: the phone's screen draws it.
 */
import { type AppClient, LinkLost } from "@omp-app/client";
import {
  asSentence,
  ChatSessionPort,
  type WorkDraftKey,
  type WorkThreadAnswer,
  type WorkThreadQuestionType,
  WorkThreadsPort,
} from "@omp-app/contracts";
import type { HostDialogAnswer } from "@omp-app/contracts/chat-host";
import { afterSend } from "../../chat/restored";
import { timedSend } from "../../perf/sends";
import { changeKept, keepBack, readKept } from "./kept";
import { type Draft, keptDrafts, NO_DRAFTS, withoutAnswers } from "./keptForms";
import { hasWords } from "./leftWords";
import { begunWith } from "./questionClocks";
import { setQuestionType } from "./questionTypes";
import {
  asMessage,
  beginRound,
  boxed,
  type DoneThread,
  ELSEWHERE,
  EMPTY_DRAFT,
  follow,
  type Given,
  give,
  IN_ITS_BOX,
  type OmpItem,
  ompAnswered,
  type Round,
  type RoundItem,
  refuse,
  sent,
  setDraft,
  type ThreadItem,
  TO_ITS_THREAD,
  takeBack,
  toTheEnd,
  worthKeeping,
  writtenFor,
} from "./round";
import { outboxOf } from "./threads";

/** How long an answer can be taken back; it goes to the server then. */
export const TAKE_BACK_MS = 5_000;
/** How long the line says what became of a question that went by itself. */
const TOLD_MS = 5_000;
/** How soon what is written is on this device: an app that crashes or is ended has no time to look away. */
const KEPT_WITHIN_MS = 1_000;

const ON_THE_WAY = new WeakMap<AppClient, Set<string>>();
/** The questions whose answer this page is sending: a round left and opened again at once does not ask them again. */
function onTheWay(client: AppClient): Set<string> {
  const keys = ON_THE_WAY.get(client) ?? new Set<string>();
  ON_THE_WAY.set(client, keys);
  return keys;
}

const keptAt = ({ asked }: ThreadItem): WorkDraftKey => `answers:${asked.thread}:${asked.ask}`;
const replyBox = ({ asked }: ThreadItem): WorkDraftKey => `reply:${asked.thread}`;
/** Why, as a part of a sentence. */
const say = (failure: unknown): string =>
  (failure instanceof Error ? failure.message : String(failure)).replace(/\.$/, "");

export class RoundRun {
  /** Null until the questions are read. */
  #round: Round | null = null;
  readonly #listeners = new Set<() => void>();
  readonly #client: AppClient;
  readonly #onLost: (reason: string) => void;
  #holding: ReturnType<typeof setTimeout> | undefined;
  #telling: ReturnType<typeof setTimeout> | undefined;
  #keeping: ReturnType<typeof setTimeout> | undefined;
  /** omp's questions whose own card is sending their answer. */
  readonly #answering = new Set<string>();
  /** What the person did in a question itself, in place of an answer. */
  readonly #did = new Map<string, string>();
  /** The questions whose kept draft was read. */
  readonly #read = new Map<string, Promise<void>>();
  /** What is kept of each, as this round read or kept it; `here`: on this device alone. */
  readonly #kept = new Map<string, { readonly draft: Draft; readonly here: boolean }>();
  #closed = false;
  /** A thread is open over it. */
  #lookedAway = false;
  /** Its page, or the app, is out of sight. */
  #hidden = false;
  /** The questions that wait, as heard last. */
  #items: readonly RoundItem[] = [];
  #waiting(): readonly RoundItem[] {
    const going = onTheWay(this.#client);
    return going.size === 0 ? this.#items : this.#items.filter(({ key }) => !going.has(key));
  }

  /** `onLost` says what did not go through and where it is, once the round shows nothing of it. */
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
    if (round === null) {
      this.#set(beginRound(waiting, now));
      return;
    }
    const next = follow(round, waiting, this.#answering, now);
    const before = round.left[0]?.key;
    const did = before === undefined ? undefined : this.#did.get(before);
    const went = did !== undefined && next.told === ELSEWHERE && next.left[0]?.key !== before;
    this.#set(went ? { ...next, told: did } : next);
  }

  /**
   * The person did in the question itself what it asks for (allowed a chat on a computer), and it goes as the server hears
   * of that: what is said then. Null: it did not come about.
   */
  did(key: string, words: string | null): void {
    if (words === null) this.#did.delete(key);
    else this.#did.set(key, words);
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
    if (this.#round?.held == null) return;
    this.#holding = setTimeout(this.#sendHeld, TAKE_BACK_MS);
    this.#keepSoon();
  }

  toTheEnd(): void {
    this.#change(toTheEnd);
  }

  takeBack(): void {
    clearTimeout(this.#holding);
    this.#change(takeBack);
    // It may no longer wait by now.
    this.heard(this.#items);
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
    this.#keepSoon();
  }

  /** Words said for a question, which come seconds after: false when it has its answer by then. */
  addWords(item: ThreadItem, add: (draft: Draft) => Draft): boolean {
    const round = this.#round;
    if (round === null || !round.left.some(({ key }) => key === item.key)) return false;
    this.#begun(round.left.find(({ key }) => key === item.key));
    const draft = add(round.drafts[item.key] ?? EMPTY_DRAFT);
    this.#set(setDraft(round, item.key, draft));
    if (this.#lookedAway || this.#hidden) this.#addToKept(item, draft, add);
    else this.#keepSoon();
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

  /** The person looks away, at a thread opened over it: the held answer goes, and what is written is kept. */
  lookAway(): void {
    this.#lookedAway = true;
    this.#putBy();
  }
  /** The page or the app goes out of sight, where it may end any time, or is back: with what was written as it was. */
  hide(hidden: boolean): void {
    this.#hidden = hidden;
    if (hidden) this.#putBy();
  }
  #putBy(): void {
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
    clearTimeout(this.#keeping);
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
        void this.#refused(held, failure);
      },
    );
  };

  async #refused(done: DoneThread, failure: unknown): Promise<void> {
    if (!(await this.#waits(done.item))) {
      // Over a line that broke, the answer the server has may be this one.
      if (!(failure instanceof LinkLost)) this.#goesToItsThread(done, say(failure));
      return;
    }
    const reason = say(failure);
    this.#change((round) => refuse(round, done, reason));
    if (!this.#closed) return;
    this.#keepDrafts();
    this.#onLost(`Could not send an answer. ${asSentence(reason)} The question is still open.`);
  }

  /**
   * The server took no answer, as the question no longer waits: it was withdrawn, answered in another place, or its time was
   * over. What was written goes into the thread as a message, so the chat has it all the same; a choice alone only where the
   * chat went on without one, as in another place it was the person who answered.
   */
  #goesToItsThread(done: DoneThread, reason: string): void {
    const { item, given } = done;
    const draft = writtenFor(done);
    const skipped = given.kind === "answer" && given.answer.skipped;
    if (draft === null || skipped) return;
    if (!hasWords(draft) && !reason.includes("went ahead")) return;
    if (given.kind !== "answer") {
      this.#toItsBox(item, draft);
      return;
    }
    const text = asMessage(item.asked.question, draft);
    const box = replyBox(item);
    void this.#forget(item);
    outboxOf(this.#client)
      .send({ kind: "message", thread: item.asked.thread, text, images: [], box })
      .then(
        () => {
          this.#change((round) => ({ ...round, told: TO_ITS_THREAD }));
          // The question's own card, opened as it ended, put the same words in the thread's box.
          void changeKept(this.#client, box, (held) => afterSend(held, text));
        },
        (failure: unknown) => {
          void keepBack(this.#client, box, text);
          this.#onLost(
            `Could not send your text in “${item.asked.title}”. ${asSentence(say(failure))} The text is in the reply box of that thread.`,
          );
        },
      );
  }
  /** Not sent, and never asked for again: it waits in the thread's reply box. */
  #toItsBox(item: ThreadItem, draft: Draft): void {
    void this.#forget(item);
    const box = replyBox(item);
    const text = asMessage(item.asked.question, draft);
    void keepBack(this.#client, box, text).then(async () => {
      if (!(await this.#isAnswered(item, draft))) return;
      await changeKept(this.#client, box, (held) => afterSend(held, text));
      this.#change((round) => (round.told === IN_ITS_BOX ? { ...round, told: null } : round));
    });
    this.#change((round) => boxed(round, item.key, Date.now()));
  }

  /**
   * Whether these words are in the answer the question has: begun in its thread, on another device too, they were read
   * here as what is kept, and were sent from there while this round had the question on the screen.
   */
  async #isAnswered({ asked }: ThreadItem, { typed = "", note = "" }: Draft): Promise<boolean> {
    try {
      const { entries } = await this.#client.port(WorkThreadsPort).read({ id: asked.thread });
      const last = entries.findLast(
        (entry) =>
          entry.type === "answer" &&
          entry.ask === asked.ask &&
          entry.questionId === asked.question.id,
      );
      if (last?.type !== "answer") return false;
      const said = `${last.answer.typed ?? ""}\n${last.answer.note ?? ""}`;
      return said.includes(typed.trim()) && said.includes(note.trim());
    } catch {
      return false;
    }
  }

  /** Whether the question still waits. */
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
      if (draft !== undefined) this.#kept.set(item.key, { draft, here: false });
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
      if (item.kind !== "thread" || draft === undefined) continue;
      if (round?.over.includes(item.key)) this.#toItsBox(item, draft);
      else this.#keep(item, draft);
    }
  }
  /** Keeps it on this device while it is still being written, with what can still be taken back. */
  #keepSoon(): void {
    this.#keeping ??= setTimeout(() => {
      this.#keeping = undefined;
      const round = this.#round;
      if (round === null) return;
      for (const item of round.left) {
        const draft = round.drafts[item.key];
        // Of a question that ended meanwhile too: its own card puts it in the thread's reply box, should the app end now.
        if (item.kind === "thread" && draft !== undefined) this.#keep(item, draft, true);
      }
      const written = round.held && writtenFor(round.held);
      if (round.held !== null && written !== null) this.#keep(round.held.item, written, true);
    }, KEPT_WITHIN_MS);
  }
  #keep(item: ThreadItem, draft: Draft, here = false): void {
    const { question } = item.asked;
    const kept = this.#kept.get(item.key);
    if (kept === undefined && !worthKeeping(draft, question)) return;
    // Kept already: what stands there by now may be newer, written in the question's thread.
    if (kept?.draft === draft && (here || !kept.here)) return;
    this.#kept.set(item.key, { draft, here });
    void changeKept(
      this.#client,
      keptAt(item),
      (held) => JSON.stringify({ ...this.#drafts(held), [question.id]: draft }),
      here,
    );
  }
  /** Words said before the person looked away: they go to what is kept by now. `draft`: what the round holds with them. */
  #addToKept(item: ThreadItem, draft: Draft, add: (draft: Draft) => Draft): void {
    const { id } = item.asked.question;
    this.#kept.set(item.key, { draft, here: false });
    void changeKept(this.#client, keptAt(item), (held) => {
      const drafts = this.#drafts(held);
      const now = drafts[id];
      return JSON.stringify({ ...drafts, [id]: now === undefined ? draft : add(now) });
    });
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
    if (round.told !== was?.told) clearTimeout(this.#telling);
    // Words that wait in a thread are said until the next question is done: the person was away as they went there.
    if (round.told !== null && round.told !== was?.told && round.told !== IN_ITS_BOX) {
      this.#telling = setTimeout(() => this.#change((now) => ({ ...now, told: null })), TOLD_MS);
    }
    const item = round.left[0];
    if (item?.kind === "thread" && !this.#closed) this.#readKept(item);
  }
}
