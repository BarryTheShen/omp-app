/** The texts of the pages' boxes, as the server keeps them, behind the app's own port of them. */
import type { Json } from "./omp";

const SOURCES = "../../../../packages/server/src/modules/A1";
const load = async <Parts>(path: string): Promise<Parts> =>
  (await import(`${SOURCES}/${path}`)) as Parts;
export const { createDraftStoreRegistration } = await load<{
  createDraftStoreRegistration(context: Json): unknown;
}>("ports/draft-store");
const { DraftConflict } = await load<{
  DraftConflict: new (now: string | null) => Error;
}>("drafts/store");

/** A chat's box by its id, one of Workbench's by its key. */
const keyOf = (scope: Json): string => String(scope.threadId ?? scope.key);

export class Drafts {
  readonly texts = new Map<string, { readonly text: string; readonly revision: string }>();
  readonly #listeners = new Set<(key: string) => void>();
  #writes = 0;
  /** Told of each text as it is written. */
  tells: (key: string, text: string) => void = () => undefined;

  #draft(scope: Json): Json | null {
    const kept = this.texts.get(keyOf(scope));
    return kept === undefined
      ? null
      : {
          scope,
          ...kept,
          attachments: [],
          failedSends: [],
          updatedAt: new Date().toISOString(),
        };
  }
  #changes(scope: Json, expected: unknown, text: string): void {
    const key = keyOf(scope);
    const now = this.texts.get(key)?.revision ?? null;
    if (now !== expected) throw new DraftConflict(now);
    this.#writes += 1;
    this.tells(key, text);
    if (text === "") this.texts.delete(key);
    else this.texts.set(key, { text, revision: this.#writes.toString(16).padStart(64, "0") });
    for (const listener of [...this.#listeners]) listener(key);
  }
  async get({ scope }: { scope: Json }) {
    return { draft: this.#draft(scope) };
  }
  async save({ scope, draft, expectedRevision }: { scope: Json; draft: Json } & Json) {
    this.#changes(scope, expectedRevision, String(draft.text));
    return this.#draft(scope);
  }
  async clear({ scope, expectedRevision }: { scope: Json } & Json) {
    const was = this.texts.has(keyOf(scope));
    this.#changes(scope, expectedRevision, "");
    return { cleared: was, revision: null };
  }
  subscribe(scope: Json, listener: (changed: Json) => void): () => void {
    const hears = (key: string): void => {
      if (key === keyOf(scope)) listener({ scope, draft: this.#draft(scope) });
    };
    this.#listeners.add(hears);
    return () => this.#listeners.delete(hears);
  }
}
