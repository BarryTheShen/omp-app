/**
 * When a pane opens its chat (#2768). On a desktop the panes of a workspace open together, once that workspace has been
 * in front: a page coming back with several workspaces opened every chat of every one of them at once, each drawing its
 * history out of sight, and froze for seconds (WebKit, 7 workspaces: 1.7 to 2.4 s). A phone shows one pane, yet every
 * tab and pane it keeps comes back with the page: each would open its chat (a new chat starting an omp of its own) over
 * the phone's one connection. There a pane opens only once it is the pane in front.
 */
export class OpenGate {
  #everyPane: boolean;
  /** Panes let through on a phone: each came to the front once. */
  readonly #allowed = new Set<string>();
  /** Workspaces (each its dockview's id) that have been in front: on a desktop, their panes open. */
  readonly #shownViews = new Set<string>();
  readonly #waiting = new Map<string, { readonly view: string; readonly open: () => void }>();

  constructor(everyPane: boolean) {
    this.#everyPane = everyPane;
  }

  /**
   * Every pane of a workspace that has been in front opens (a desktop), or only the panes let through (a phone); a change
   * to a desktop opens the waiting panes of those workspaces.
   */
  setEveryPane(everyPane: boolean): void {
    this.#everyPane = everyPane;
    if (!everyPane) return;
    for (const [paneId, waiting] of this.#waiting) {
      if (!this.#shownViews.has(waiting.view)) continue;
      this.#waiting.delete(paneId);
      waiting.open();
    }
  }

  /** The pane came to the front: its chat opens now, and later ones in it at once. */
  allow(paneId: string): void {
    this.#allowed.add(paneId);
    const waiting = this.#waiting.get(paneId);
    if (waiting === undefined) return;
    this.#waiting.delete(paneId);
    waiting.open();
  }

  /** The workspace came to the front: on a desktop its panes open now, and the ones it gets later at once. */
  showView(viewId: string): void {
    this.#shownViews.add(viewId);
    if (!this.#everyPane) return;
    for (const [paneId, waiting] of this.#waiting) {
      if (waiting.view !== viewId) continue;
      this.#waiting.delete(paneId);
      waiting.open();
    }
  }

  /** Settles when the pane, in the workspace whose dockview is `viewId`, may open its chat. */
  wait(paneId: string, viewId: string): Promise<void> {
    if (this.#allowed.has(paneId) || (this.#everyPane && this.#shownViews.has(viewId)))
      return Promise.resolve();
    return new Promise((resolve) => {
      this.#waiting.set(paneId, { view: viewId, open: resolve });
    });
  }

  /** The pane closed: nothing waits for it any more. */
  forget(paneId: string): void {
    this.#waiting.delete(paneId);
    this.#allowed.delete(paneId);
  }
}
