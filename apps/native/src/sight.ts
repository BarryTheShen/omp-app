/**
 * Whether a part of the screen can be seen, told to those who ask and never drawn for: a part that had it as a value was
 * drawn once more as it was covered. Pure.
 */
export class Sight {
  readonly #within: Sight | null;
  readonly #hidden = new Set<string>();
  readonly #listeners = new Set<() => void>();

  /** `within`: what it is a part of; out of sight with it. */
  constructor(within: Sight | null = null) {
    this.#within = within;
  }

  readonly now = (): boolean => this.#hidden.size === 0 && (this.#within?.now() ?? true);

  readonly subscribe = (heard: () => void): (() => void) => {
    const stopWithin = this.#within?.subscribe(heard);
    this.#listeners.add(heard);
    return () => {
      stopWithin?.();
      this.#listeners.delete(heard);
    };
  };

  /** `why`: each thing that hides it does so by its own name; it is seen once none does. */
  hide(why: string, hidden: boolean): void {
    const was = this.now();
    if (hidden) this.#hidden.add(why);
    else this.#hidden.delete(why);
    if (this.now() !== was) for (const heard of [...this.#listeners]) heard();
  }
}
