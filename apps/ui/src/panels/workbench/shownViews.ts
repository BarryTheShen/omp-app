/**
 * What each chat's Workbench shows, kept while the page is open: its list, a thread, or the form of a new one. A thread
 * is there again when the page is loaded again, as a new release has it done, like the side panel it is in
 * (`panel-state.ts`).
 */
import { ThreadId, WorkThreadId } from "@omp-app/contracts";
import { isStandIn } from "./outbox";

export type WorkbenchView =
  | { readonly kind: "list" }
  | {
      readonly kind: "thread";
      readonly id: WorkThreadId;
      /** The entry a quote's press opened it at; each press opens it there anew. */
      readonly at?: { readonly entry: string; readonly pressed: number };
    }
  | { readonly kind: "new" };

const KEY = "omp-app.ui.workbench-threads";
/** The threads of this many chats are kept, of those that showed one last. */
const MOST = 20;

export class ShownViews {
  readonly #storage: () => Storage;
  #views: Map<ThreadId, WorkbenchView> | null = null;

  /** `storage`: the page's own, which a reload brings back. */
  constructor(storage: () => Storage) {
    this.#storage = storage;
  }

  of(chat: ThreadId | null): WorkbenchView {
    return (chat === null ? undefined : this.#all().get(chat)) ?? { kind: "list" };
  }

  set(chat: ThreadId, view: WorkbenchView): void {
    const views = this.#all();
    // The last ones shown stand last.
    views.delete(chat);
    views.set(chat, view);
    // (One still on its way to the server has another id by the next load.)
    const threads = [...views].flatMap(([of, shown]) =>
      shown.kind === "thread" && !isStandIn(shown.id) ? [[of, shown.id]] : [],
    );
    try {
      this.#storage().setItem(KEY, JSON.stringify(threads.slice(-MOST)));
    } catch {
      // Storage may be off: a page loaded again begins with the lists.
    }
  }

  #all(): Map<ThreadId, WorkbenchView> {
    this.#views ??= new Map(this.#kept());
    return this.#views;
  }

  #kept(): readonly (readonly [ThreadId, WorkbenchView])[] {
    try {
      const kept: unknown = JSON.parse(this.#storage().getItem(KEY) ?? "[]");
      if (!Array.isArray(kept)) return [];
      return kept.map(([chat, thread]) => [
        ThreadId.parse(chat),
        { kind: "thread", id: WorkThreadId.parse(thread) },
      ]);
    } catch {
      // Off, or not ours.
      return [];
    }
  }
}
