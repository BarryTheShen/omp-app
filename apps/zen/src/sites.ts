/**
 * The sites the panel's chat may go to. It works in the person's own browser, signed in as they are, and a page's words can
 * mislead it: hidden ones could send it to their mail and out again. So the site they had in front as they wrote is open to
 * it, and any other only after their yes, asked once for each site and good for as long as the panel shows that chat.
 */

/** A page's site, as the question names it: its host, a `www.` aside; a page without one (a file) is its kind of address. */
export function siteOf(address: string): string {
  const url = new URL(address);
  return url.host === "" ? url.protocol : url.host.replace(/^www\./, "");
}

export class Sites {
  readonly #ask: (site: string, signal: AbortSignal) => Promise<boolean>;
  readonly #changed: (open: readonly string[]) => void;
  #open: Set<string>;
  /** The site of the message whose reply runs; null while none runs that the person's message began. */
  #here: string | null = null;
  /** Said no to: not asked again until the person writes again. */
  readonly #refused = new Set<string>();
  /** The questions the person has before them: a second call to the same site waits for the same answer. */
  readonly #asking = new Map<string, Promise<boolean>>();

  constructor(
    ask: (site: string, signal: AbortSignal) => Promise<boolean>,
    open: Iterable<string> = [],
    changed: (open: readonly string[]) => void = () => undefined,
  ) {
    this.#ask = ask;
    this.#open = new Set(open);
    this.#changed = changed;
  }

  /** The sites open to the chat now. */
  open(): readonly string[] {
    return [...this.#open];
  }

  /** The person wrote with the page at `address` in front of them (none: a tab without an address); a reply begins. */
  wrote(address: string | undefined): void {
    this.#refused.clear();
    this.#here = address ? siteOf(address) : null;
    if (this.#here !== null) this.#add(this.#here);
  }

  /** No reply runs any more. */
  ended(): void {
    this.#here = null;
  }

  /**
   * The panel shows another chat: what they let the one before do does not hold for it. A new chat has its name only once
   * its first message went, so the site they had in front as they wrote that one stays open.
   */
  forget(): void {
    this.#open = new Set(this.#here === null ? [] : [this.#here]);
    this.#refused.clear();
    this.#changed(this.open());
  }

  /** Settles once the chat may act on the page at `address`; rejects when the person says no, or the reply ends first. */
  async visit(address: string | undefined, signal: AbortSignal): Promise<void> {
    const site = siteOf(address || "about:blank");
    if (this.#open.has(site)) return;
    if (!this.#refused.has(site)) {
      let asking = this.#asking.get(site);
      if (asking === undefined) {
        asking = this.#ask(site, signal).finally(() => this.#asking.delete(site));
        this.#asking.set(site, asking);
      }
      if (await asking) {
        this.#add(site);
        return;
      }
      this.#refused.add(site);
    }
    throw new Error(`The person did not let this chat go to ${site}.`);
  }

  #add(site: string): void {
    if (this.#open.has(site)) return;
    this.#open.add(site);
    this.#changed(this.open());
  }
}
