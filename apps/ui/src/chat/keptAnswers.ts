/**
 * Answers half given to omp's questions, for a card drawn anew: the chat opened afresh, or the page loaded again, took
 * them until 2026-12-24. In this page's memory whole; in the tab's session storage without the texts typed on one line,
 * which may be a key and are never written anywhere.
 */
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

const KEY = "omp-app:half-answers";
/** The questions answered last elsewhere are never heard of here: the oldest go. */
const KEPT_ANSWERS = 20;

/** `asked`: what the question says. omp numbers its questions from 1 again at each start, so the id alone is not enough. */
interface Kept {
  readonly chat: string;
  readonly id: string;
  readonly asked: string;
  readonly given: unknown;
}

/** A text as it may be written: only one of more than one line. */
export const writtenText = (text: string | undefined): string | undefined =>
  text?.trim().includes("\n") ? text : undefined;

export class HalfAnswers {
  readonly #storage: () => Storage;
  #inPage: readonly Kept[] = [];

  constructor(storage: () => Storage) {
    this.#storage = storage;
  }

  read(chat: string, id: string, asked: string): unknown {
    const same = (kept: Kept): boolean =>
      kept.chat === chat && kept.id === id && kept.asked === asked;
    return (this.#inPage.find(same) ?? this.#written().find(same))?.given;
  }

  /** What is given so far; `written`: the same without what must not be written. */
  keep(question: Omit<Kept, "given">, given: unknown, written: unknown): void {
    this.#inPage = this.#with(this.#inPage, { ...question, given });
    this.#write(this.#with(this.#written(), { ...question, given: written }));
  }

  /** It was answered. */
  forget(chat: string, id: string): void {
    const others = (kept: Kept): boolean => kept.chat !== chat || kept.id !== id;
    this.#inPage = this.#inPage.filter(others);
    this.#write(this.#written().filter(others));
  }

  #with(all: readonly Kept[], next: Kept): readonly Kept[] {
    return [...all.filter(({ chat, id }) => chat !== next.chat || id !== next.id), next].slice(
      -KEPT_ANSWERS,
    );
  }

  #written(): readonly Kept[] {
    try {
      return JSON.parse(this.#storage().getItem(KEY) ?? "[]");
    } catch {
      return [];
    }
  }

  #write(all: readonly Kept[]): void {
    try {
      this.#storage().setItem(KEY, JSON.stringify(all));
    } catch {
      // No session storage, or a full one: they last as long as the page.
    }
  }
}

export const halfAnswers = new HalfAnswers(() => sessionStorage);

/** What a question's card reads as it is drawn and keeps at each change. */
export interface HalfAnswer<T> {
  readonly given: T | undefined;
  readonly keep: (given: T, written: T) => void;
}
