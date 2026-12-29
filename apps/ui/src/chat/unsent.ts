import type { FolderPath, ThreadId } from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import { type DraftKeeper, deviceKeeper } from "./drafts";

/** The chat a message goes to: an open one, or the new chat of a pane, which has no id until omp opens it. */
export type UnsentHome = `thread:${string}` | `new-chat:${string}`;

export const threadHome = (threadId: ThreadId): UnsentHome => `thread:${threadId}`;
export const newChatHome = (paneChat: string): UnsentHome => `new-chat:${paneChat}`;

/** Whether a message kept there begins its chat. */
export const beginsChat = (home: UnsentHome): boolean => home.startsWith("new-chat:");

/** A message you sent that the server has not answered for yet. */
export interface UnsentMessage {
  /** The server takes a message once by it (`sendOnce`), whichever page or run of the app sends it again. */
  readonly sendId: string;
  readonly at: number;
  readonly text: string;
  readonly mode: "auto" | "followUp";
  readonly images: readonly ChatHostImage[];
  /** Where a new chat starts, for one that is started again only to send this. */
  readonly folder: FolderPath | null;
  /** The program its chat runs on, omp when left out: a chat begun again to send this is one of that program too. */
  readonly harness?: string;
  /** A notice a Stop took out of omp's queue: it goes with the next reply, and begins none (`MessageSender`). */
  readonly withNextReply?: true;
}

type Kept = Readonly<Partial<Record<UnsentHome, readonly UnsentMessage[]>>>;

const KEPT = "chat-outbox";
/** One kept longer than this goes back into its chat's box: sent by itself a day later, it would answer the wrong thing. */
export const UNSENT_FOR_MS = 24 * 60 * 60_000;
/** A chat not opened for this long after that never will be. */
const FORGOTTEN_AFTER_MS = 30 * UNSENT_FOR_MS;

/**
 * Every chat's messages on their way, kept on this device from Send until the server has them or their words are back in
 * the box. A message left the box at once and lived only in the page meanwhile: a reload, a crash or a phone that ended
 * the app in the background lost it, and on a bad line that is seconds to minutes (Dec 22). Read again with each
 * change, as another window of the same browser keeps its own there too.
 */
export class UnsentMessages {
  readonly #keeper: () => DraftKeeper;
  /** The reads and writes, one after the other. */
  #last: Promise<unknown> = Promise.resolve();

  constructor(keeper: () => DraftKeeper = deviceKeeper) {
    this.#keeper = keeper;
  }

  keep(home: UnsentHome, message: UnsentMessage): void {
    this.#change((kept) => ({
      ...kept,
      [home]: [...(kept[home] ?? []).filter(({ sendId }) => sendId !== message.sendId), message],
    }));
  }

  /** The server has it, or its words are in the box again. */
  drop(sendId: string): void {
    this.#change((kept) =>
      Object.fromEntries(
        Object.entries(kept)
          .map(([home, messages]) => [home, messages?.filter((each) => each.sendId !== sendId)])
          .filter(([, messages]) => (messages?.length ?? 0) > 0),
      ),
    );
  }

  /**
   * A new chat has its id: what was sent to begin it is that chat's. Not what was sent to one of another program that
   * was opened in its place meanwhile (`harness`: the program of the chat with the id).
   */
  begun(from: UnsentHome, to: UnsentHome, harness: string | undefined): void {
    this.#change(({ [from]: there = [], ...kept }) => {
      const its = there.filter((each) => each.harness === harness);
      const others = there.filter((each) => each.harness !== harness);
      return {
        ...kept,
        ...(others.length === 0 ? {} : { [from]: others }),
        ...(its.length === 0 ? {} : { [to]: [...(kept[to] ?? []), ...its] }),
      };
    });
  }

  /** A chat goes on under another id: what waits for it is found by that from now on. */
  move(from: UnsentHome, to: UnsentHome): void {
    this.#change(({ [from]: moved, ...kept }) =>
      moved === undefined ? kept : { ...kept, [to]: [...(kept[to] ?? []), ...moved] },
    );
  }

  /** The chats open in this page, each by where its messages are kept now: they send their own. */
  readonly #attended = new Set<() => UnsentHome>();
  readonly #leftListeners = new Set<() => void>();

  attend(home: () => UnsentHome): () => void {
    this.#attended.add(home);
    return () => void this.#attended.delete(home);
  }

  isAttended(home: UnsentHome): boolean {
    for (const each of this.#attended) if (each() === home) return true;
    return false;
  }

  /** A message stays kept with nobody sending it: whoever listens looks through what is kept (`deliverUnsent`). */
  leave(): void {
    for (const listener of this.#leftListeners) listener();
  }

  onLeft(listener: () => void): () => void {
    this.#leftListeners.add(listener);
    return () => void this.#leftListeners.delete(listener);
  }

  /** What a chat still has on its way, oldest first. */
  async of(home: UnsentHome): Promise<readonly UnsentMessage[]> {
    return (await this.all())[home] ?? [];
  }

  all(): Promise<Kept> {
    const read = this.#last
      .then(() => this.#keeper().get(KEPT))
      .then(keptIn)
      .catch((): Kept => ({}));
    this.#last = read;
    return read;
  }

  #change(change: (kept: Kept) => Kept): void {
    this.#last = this.#last
      .then(() =>
        this.#keeper().update(KEPT, (raw) => {
          const next = change(keptIn(raw));
          return Object.keys(next).length === 0 ? undefined : JSON.stringify(next);
        }),
      )
      // Kept nowhere (a private window): it goes on its way all the same.
      .catch(() => undefined);
  }
}

function keptIn(raw: string | undefined): Kept {
  if (raw === undefined) return {};
  const since = Date.now() - FORGOTTEN_AFTER_MS;
  try {
    return Object.fromEntries(
      Object.entries(JSON.parse(raw) as Kept).map(([home, messages]) => [
        home,
        messages?.filter(({ at }) => at > since),
      ]),
    );
  } catch {
    return {};
  }
}

export const unsentMessages = new UnsentMessages();
