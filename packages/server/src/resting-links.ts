/**
 * The links of apps whose person left them but that stay connected a while (`A0.app.restLink`, `host.link-rest`): an
 * iPhone app that goes on behind others. Nobody looks at one, so a chat open there is told about as if no page showed
 * it, and while it is quiet it gets a beat only now and then, so the phone's radio rests too.
 */
export class RestingLinks {
  readonly #ids = new Set<string>();

  /** A link's app went behind others (`resting`) or came back; a link that ended is let go of the same way. */
  set(connectionId: string, resting: boolean): void {
    if (resting) this.#ids.add(connectionId);
    else this.#ids.delete(connectionId);
  }

  has(connectionId: string): boolean {
    return this.#ids.has(connectionId);
  }
}
