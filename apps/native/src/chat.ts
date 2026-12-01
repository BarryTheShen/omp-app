/**
 * One chat, open on the server and followed live: the web app's open (`apps/ui/src/chat/controller.ts` `#open`) without
 * what only a browser pane does (panes kept, embeds, subagents, side questions, perf marks). Its state is the web app's
 * own `ChatStore`, read by React with `useSyncExternalStore`.
 *
 * Order, as the web app's: the server's open goes out beside the read of the file's window; the subscription follows
 * the window, from the first event the server holds (`afterSeq: 0`), so nothing between them is lost; the replay applies
 * as history, live events as news. A finished turn is read back from the file, so every entry has omp's own id.
 */
import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { AppClient, AppClientSubscription } from "@omp-app/client";
import {
  AppFailure,
  type ChatSessionClient,
  type ChatSessionEvent,
  ChatSessionPort,
  type EntryId,
  SessionFileStore,
  type ThreadId,
} from "@omp-app/contracts";
import {
  type ChatHostMethod,
  type ChatHostMethodMap,
  isHostDialogRequest,
} from "@omp-app/contracts/chat-host";
import { ChatStore } from "../../ui/src/chat/store";

/** A phone's window of the chat's file, first and each older one: enough for a screen and more, quick on a slow link. */
const WINDOW_BYTES = 128 * 1024;

export class NativeChat {
  readonly store = new ChatStore();
  #sessionFile: string | null = null;
  #subscription: AppClientSubscription<ChatSessionEvent> | null = null;
  #live = false;
  #disposed = false;
  #viewHeld = false;
  #replayEndedTurn = false;
  #stopLinkWatch: () => void;

  constructor(
    private readonly client: AppClient,
    readonly threadId: ThreadId,
  ) {
    this.#stopLinkWatch = this.#holdAcrossLinks();
  }

  async open(): Promise<void> {
    const chat = this.#chat();
    const opening = chat.open({ threadId: this.threadId });
    opening.catch(() => undefined);
    const opened = await opening;
    this.#viewHeld = true;
    if (this.#disposed) return this.#release();
    this.#sessionFile = opened.sessionFile;
    await this.#readWindow();
    if (this.#disposed) return this.#release();
    const subscribing = this.client.subscribe(ChatSessionPort, "event", {
      scope: this.threadId,
      afterSeq: 0,
      onEvent: (payload) => this.#onEvent(payload),
    });
    const setup = Promise.all([
      chat.setEventOptions({ threadId: this.threadId, messageUpdates: "delta" }),
      this.#request("set_ask_dialog", { enabled: true }).catch(() => undefined),
      this.#request("set_form_dialog", { enabled: true }).catch(() => undefined),
      this.#readState(),
    ]);
    setup.catch(() => undefined);
    this.#subscription = await subscribing;
    if (this.#disposed) {
      await this.#subscription.unsubscribe();
      return;
    }
    this.#live = true;
    // What came neither in the window nor in the replay (a turn that ended between them, or a history the server no
    // longer holds) is read from the file once more.
    if (this.#subscription.historyLost || (this.#replayEndedTurn && this.store.beyondWindow))
      this.#refreshWindow();
    await setup;
    if (this.#disposed) return;
    this.store.setPhase("live");
    chat
      .openRequests({ threadId: this.threadId })
      .then((open) => {
        if (!this.#disposed)
          this.store.restoreRequests(open.map((item) => item.request).filter(isHostDialogRequest));
      })
      .catch(() => undefined);
  }

  /** The window before the oldest entry shown, as the reader nears the top. */
  async loadOlder(): Promise<void> {
    const snapshot = this.store.getSnapshot();
    const before = this.store.oldestId;
    if (
      this.#sessionFile === null ||
      before === null ||
      !snapshot.hasOlder ||
      snapshot.olderLoad === "loading"
    )
      return;
    this.store.setOlderLoad("loading");
    try {
      const window = await this.client.port(SessionFileStore).readEntryWindow({
        sessionFile: this.#sessionFile,
        before: before as EntryId,
        byteBudget: WINDOW_BYTES,
      });
      if (this.#disposed) return;
      this.store.prependWindow(window.entries as unknown as SessionEntry[], window.hasOlder);
      this.store.setOlderLoad("idle");
    } catch {
      if (!this.#disposed) this.store.setOlderLoad("failed");
    }
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    this.#stopLinkWatch();
    const subscription = this.#subscription;
    this.#subscription = null;
    await subscription?.unsubscribe().catch(() => undefined);
    await this.#release();
    this.store.dispose();
  }

  #chat(): ChatSessionClient {
    // The port's generic client types `request` as unknown; `ChatSessionClient` types it by method.
    return this.client.port(ChatSessionPort) as ChatSessionClient;
  }

  #request<M extends ChatHostMethod>(
    method: M,
    params: ChatHostMethodMap[M]["params"],
  ): Promise<ChatHostMethodMap[M]["result"]> {
    return this.#chat().request({ threadId: this.threadId, method, params });
  }

  async #readState(): Promise<void> {
    const asked = this.store.activityMark;
    const state = await this.#request("get_state", {});
    if (!this.#disposed) this.store.setState(state, asked);
  }

  async #readWindow(): Promise<void> {
    const sessionFile = this.#sessionFile;
    if (sessionFile === null) return;
    try {
      const window = await this.client.port(SessionFileStore).readEntryWindow({
        sessionFile,
        byteBudget: WINDOW_BYTES,
        prepareOlder: true,
      });
      if (!this.#disposed)
        this.store.setWindow(window.entries as unknown as SessionEntry[], window.hasOlder);
    } catch (failure) {
      // omp writes a new chat's file once its first reply is done: until then what is live comes with its events.
      if (!(failure instanceof AppFailure && failure.appError.code === "not_found")) throw failure;
      if (!this.#disposed) this.store.setWindow([], false);
    }
  }

  #refreshWindow(): void {
    this.#readWindow().catch(() => undefined);
  }

  #onEvent(payload: ChatSessionEvent): void {
    if (payload.kind === "moved") this.#sessionFile = payload.sessionFile;
    this.store.apply(payload, !this.#live);
    if (payload.kind === "host_request") {
      if (this.#live && isHostDialogRequest(payload.request))
        this.store.addRequest(payload.request);
      return;
    }
    if (payload.kind !== "event") return;
    if (!this.#live) {
      if (payload.event.type === "agent_end") this.#replayEndedTurn = true;
      return;
    }
    if (payload.event.type === "agent_end") this.#refreshWindow();
    if (payload.event.type === "model_changed") this.#readState().catch(() => undefined);
  }

  /**
   * A link that drops loses the view it held (the server's `releaseConnection`); the client resumes the subscription on
   * the new link by itself. Once open again, the chat takes its view back and reads its file and state again, for what
   * happened while the link was down.
   */
  #holdAcrossLinks(): () => void {
    let away = false;
    return this.client.onConnectionState((event) => {
      if (event.state !== "open") {
        if (this.#live) this.store.setPhase("reconnecting");
        this.#viewHeld = false;
        away = true;
        return;
      }
      if (!away || this.#disposed || !this.#live) return;
      away = false;
      void this.#chat()
        .open({ threadId: this.threadId })
        .then(() => {
          this.#viewHeld = true;
          if (this.#disposed) return this.#release();
          this.#refreshWindow();
          this.store.setPhase("live");
          return this.#readState();
        })
        .catch(() => undefined);
    });
  }

  async #release(): Promise<void> {
    if (!this.#viewHeld) return;
    this.#viewHeld = false;
    await this.#chat()
      .close({ threadId: this.threadId })
      .catch(() => undefined);
  }
}
