/**
 * Counts how often each open chat's screen is drawn, to see that a reply in one chat draws only that chat: with chats
 * side by side, two lists drawn for each word stutter under the finger. Each reply that ends with another chat open says
 * how often its own chat was drawn and how often the quiet ones beside it (a `pane-draws` trace; the simulator's iPad
 * check reads it).
 */
export interface Drawn {
  /** Draws of the chat that answered, over its reply. */
  readonly own: number;
  /** Draws of the chats beside it that did not answer meanwhile. */
  readonly beside: number;
  /** How many such chats there were. */
  readonly quiet: number;
}

export class PaneDraws {
  readonly #counts = new Map<string, number>();
  /** Each reply under way: the counts as it began, and the other chats that answered during it. */
  readonly #replies = new Map<
    string,
    { readonly from: ReadonlyMap<string, number>; readonly busy: Set<string> }
  >();

  drew(key: string): void {
    this.#counts.set(key, (this.#counts.get(key) ?? 0) + 1);
  }

  began(key: string): void {
    for (const [other, reply] of this.#replies) if (other !== key) reply.busy.add(key);
    const busy = new Set([...this.#replies.keys()].filter((other) => other !== key));
    this.#replies.set(key, { from: new Map(this.#counts), busy });
  }

  /** The reply ended: what was drawn during it, or null with no quiet chat beside it. */
  ended(key: string): Drawn | null {
    const reply = this.#replies.get(key);
    this.#replies.delete(key);
    if (reply === undefined) return null;
    const since = (each: string) => (this.#counts.get(each) ?? 0) - (reply.from.get(each) ?? 0);
    const quiet = [...this.#counts.keys()].filter(
      (each) => each !== key && !reply.busy.has(each) && reply.from.has(each),
    );
    if (quiet.length === 0) return null;
    return {
      own: since(key),
      beside: quiet.reduce((sum, each) => sum + since(each), 0),
      quiet: quiet.length,
    };
  }

  /** The chat's window closed. */
  left(key: string): void {
    this.#counts.delete(key);
    this.#replies.delete(key);
  }
}

export const paneDraws = new PaneDraws();
