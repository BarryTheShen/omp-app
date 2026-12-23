/**
 * Something the person has to have before their eyes for it to count (a thread read up to its newest entry): done at
 * once while they look at it, else once they do.
 */
export class WhenLooked {
  readonly #act: () => void;
  #looks = false;
  #waits = false;

  constructor(act: () => void) {
    this.#act = act;
  }

  note(): void {
    if (this.#looks) this.#act();
    else this.#waits = true;
  }

  looks(now: boolean): void {
    this.#looks = now;
    if (!now || !this.#waits) return;
    this.#waits = false;
    this.#act();
  }
}
