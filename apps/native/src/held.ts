/** A state with several fields and those who follow it: a change that changes nothing is no news. Pure. */
export class Held<State extends object> {
  #state: State;
  readonly #listeners = new Set<() => void>();

  constructor(state: State) {
    this.#state = state;
  }

  readonly getSnapshot = (): State => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  change(next: Partial<State>): void {
    const same = Object.entries(next).every(([name, value]) =>
      Object.is(this.#state[name as keyof State], value),
    );
    if (same) return;
    this.#state = { ...this.#state, ...next };
    for (const listener of [...this.#listeners]) listener();
  }
}
