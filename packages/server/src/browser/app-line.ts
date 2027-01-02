import { CdpConnection, type CdpEvent } from "./cdp";
import type { RelaySide } from "./relay-side";

/**
 * The app's own connection to the person's browser, beside the chats': for the bars in the tabs (`bars.ts`), and to look
 * into tabs and close them (`own-tabs.ts`). It is made when it is first needed, and again once the browser is another or
 * was away.
 */
export class AppLine {
  readonly #side: () => RelaySide | null;
  readonly #ears = new Set<(event: CdpEvent) => void>();
  readonly #losses = new Set<() => void>();
  #line: CdpConnection | null = null;
  /** Where the line goes. */
  #to: RelaySide | null = null;

  constructor(side: () => RelaySide | null) {
    this.#side = side;
  }

  on(ear: (event: CdpEvent) => void): () => void {
    this.#ears.add(ear);
    return () => this.#ears.delete(ear);
  }

  /** Called when what was made on the line, its sessions in the tabs, is gone with it. */
  onLost(lost: () => void): void {
    this.#losses.add(lost);
  }

  /** The connection to the browser that is linked now; null while none is. */
  now(): CdpConnection | null {
    const side = this.#side();
    if (side === null) return null;
    if (this.#line !== null && side === this.#to) return this.#line;
    this.close();
    const line = CdpConnection.over((ear) => side.open("", ear));
    line.on((event) => {
      for (const ear of this.#ears) ear(event);
    });
    line.onClose(() => this.#lost(line));
    this.#line = line;
    this.#to = side;
    return line;
  }

  close(): void {
    const line = this.#line;
    if (line === null) return;
    this.#lost(line);
    line.close();
  }

  #lost(line: CdpConnection): void {
    if (this.#line !== line) return;
    this.#line = null;
    for (const lost of this.#losses) lost();
  }
}
