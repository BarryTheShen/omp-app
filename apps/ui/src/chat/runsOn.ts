import type { AppClient } from "@omp-app/client";
import { type ChatOpenResult, SessionFileStore, type ThreadId } from "@omp-app/contracts";
import { asItCan } from "../serverCan";
import { type ChatFeature, LACKS_NOTHING, lacksOf, naming, noteHarnesses } from "./harness";
import type { ChatStore } from "./store";

/**
 * The program an open chat runs on, as a list or the chat's own open names it, and with it what the app leaves out of
 * the chat (`lacks` in its store). The web's panes and the phone's screens go by it alike.
 */
export class RunsOn {
  readonly #client: AppClient;
  readonly #store: ChatStore;
  #harness: string | undefined;
  #fixed = false;
  /** The chat the last open answered for. */
  #opened: ThreadId | undefined;

  /** `harness`: what is known of it before the open: a list named it (`harnessOf`), or a new chat is to run on it. */
  constructor(client: AppClient, store: ChatStore, harness: string | undefined) {
    this.#client = client;
    this.#store = store;
    this.#is(harness);
  }

  /** Its name on the server; undefined for omp. */
  get harness(): string | undefined {
    return this.#harness;
  }

  /**
   * Whether the chat stays on it: from the first message said in it. An Edit of that one empties the chat again, and it
   * still is that program's. One that comes back was not said.
   */
  get fixed(): boolean {
    return this.#fixed;
  }

  fix(): void {
    this.#fixed = true;
  }

  /** Whether it can do this of what the app offers: what it cannot is not offered, nor asked for. */
  can(feature: ChatFeature): boolean {
    return !this.#store.getSnapshot().lacks.has(feature);
  }

  /**
   * Opens the chat by `ask`, which is given the words that have the answer name its program (none where the server does
   * not know them), and takes what the answer says of it.
   */
  async open(
    ask: (words: ReturnType<typeof naming>) => Promise<ChatOpenResult>,
  ): Promise<ChatOpenResult> {
    const words = () => naming(this.#client);
    const asked = words().harnesses;
    const opened = await asItCan(words, ask);
    this.#opened = opened.threadId;
    // Asked before this device knew that the server runs others' chats than omp's: whose this one is, is read apart.
    if (asked === undefined && words().harnesses === true) void this.#learn(opened);
    else this.#said(opened);
    return opened;
  }

  async #learn({ threadId, sessionFile, methods }: ChatOpenResult): Promise<void> {
    const row = await this.#client
      .port(SessionFileStore)
      .readSessionRow({ sessionFile, harnesses: true })
      .catch(() => undefined);
    if (row !== undefined && this.#opened === threadId)
      this.#said({ threadId, harness: row.harness, methods });
  }

  #said({ threadId, harness, methods }: Omit<ChatOpenResult, "sessionFile">): void {
    noteHarnesses([{ id: threadId, harness }]);
    this.#is(harness, methods);
  }

  /** `methods`: what its program answers; until the open has said it, as the server says for every chat of it. */
  #is(harness: string | undefined, methods?: readonly string[]): void {
    this.#harness = harness;
    if (harness === undefined) {
      this.#store.setLacks(LACKS_NOTHING);
      return;
    }
    const named = this.#client.harnesses.find(({ id }) => id === harness);
    this.#store.setLacks(lacksOf(methods ?? named?.methods ?? [], named?.features));
  }
}
