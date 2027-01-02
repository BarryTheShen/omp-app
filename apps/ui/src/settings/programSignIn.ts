import type { AppClient, AppClientSubscription } from "@omp-app/client";
import { LinkLost } from "@omp-app/client";
import {
  type ChatSessionClient,
  type ChatSessionEvent,
  ChatSessionPort,
  type FolderPath,
  type HarnessInfo,
  type ThreadId,
} from "@omp-app/contracts";
import {
  type ChatHostMethod,
  type ChatHostMethodMap,
  type HostDialogAnswer,
  type HostDialogRequest,
  isHostDialogRequest,
  type LoginProvider,
  type LoginResult,
  type ProviderAccounts,
} from "@omp-app/contracts/chat-host";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { lacksOf } from "../chat/harness";
import { OMP_ID, useNewChatsOn } from "../chat/newChatsOn";
import { notOpenOnServer } from "../chat/openFailure";
import { askOnce } from "../chat/sendOnce";
import { ChatStore } from "../chat/store";
import { OMP } from "../ompName";

/** A chat that somebody signs in through: one of theirs, for omp, or Settings' own (`SignInChat`). */
export interface SignsIn {
  readonly client: AppClient;
  readonly store: Pick<ChatStore, "subscribe" | "getSnapshot">;
  loginProviders(): Promise<readonly LoginProvider[]>;
  login(providerId: string): Promise<LoginResult>;
  cancelSignIn(): Promise<boolean>;
  providerAccounts(providerId: string): Promise<ProviderAccounts>;
  logoutAccount(
    providerId: string,
    credentialId: number,
  ): Promise<ProviderAccounts & { readonly removed: boolean }>;
  answer(id: string, answer: HostDialogAnswer): Promise<void>;
}

/** Another program than omp whose providers can be signed in to from Settings. */
export interface SignInProgram {
  readonly id: string;
  readonly name: string;
  /** It keeps more than one account of a provider. */
  readonly severalAccounts: boolean;
}

/** The place of a program's sign-in in Settings → Providers, by its id (`HarnessInfo.id`). */
export const signInAnchor = (program: string): string => `sign-in-${program}`;

/** A program's sign-in, as Settings says it: its title, and what it is to omp's. */
export const programSignInWords = (name: string) => ({
  title: `Sign-in for ${name}`,
  words: `Chats on ${name} have their own sign-ins, separate from those of ${OMP} above.`,
});

/** The programs beside omp that sign in to providers; none on a server that runs omp's chats alone. */
export function signInPrograms(programs: readonly HarnessInfo[]): readonly SignInProgram[] {
  return programs.flatMap(({ id, name, methods, features }) =>
    id !== OMP_ID && methods?.includes("login") === true
      ? [{ id, name, severalAccounts: !lacksOf(methods, features).has("accounts") }]
      : [],
  );
}

export function useSignInPrograms(client: AppClient): readonly SignInProgram[] {
  const { programs } = useNewChatsOn(client);
  return useMemo(() => signInPrograms(programs), [programs]);
}

/**
 * The question of a sign-in to put to its person. In a chat of theirs only one that belongs to a sign-in's page is
 * known as one; in Settings' own (`own`) nothing else is ever asked, so each is: which way to sign in, a key.
 */
export function signInQuestion(
  requests: readonly HostDialogRequest[],
  own: boolean,
): Extract<HostDialogRequest, { readonly method: "ui.input" | "ui.select" }> | undefined {
  return requests.find(
    (request): request is Extract<HostDialogRequest, { method: "ui.input" | "ui.select" }> =>
      own
        ? request.method === "ui.input" || request.method === "ui.select"
        : request.method === "ui.input" && request.params.signIn !== undefined,
  );
}

/** How a `SignInChat` is: on its way, there, or not, in the words of what went wrong. */
export type SignInChatState =
  | { readonly kind: "opening" }
  | { readonly kind: "open" }
  | { readonly kind: "failed"; readonly problem: string };

const OPENING: SignInChatState = { kind: "opening" };

/**
 * A chat of another program than omp that Settings has for itself: such a program signs in inside a chat, as omp does,
 * and there need be none of the person's. It stands in no list, on no device, and is gone as Settings lets it go
 * (`OpenThreadArgs.apart`). For the web app and the phone app alike.
 */
export class SignInChat implements SignsIn {
  readonly client: AppClient;
  readonly store = new ChatStore();
  readonly #harness: string;
  readonly #folder: FolderPath;
  readonly #listeners = new Set<() => void>();
  readonly #stopLinks: () => void;
  #state: SignInChatState = OPENING;
  #opened: Promise<ThreadId>;
  #events: AppClientSubscription<ChatSessionEvent> | undefined;
  #threadId: ThreadId | undefined;
  /** The link went while it was opened. */
  #linkLost = false;
  #closed = false;

  constructor(client: AppClient, harness: string, folder: FolderPath) {
    this.client = client;
    this.#harness = harness;
    this.#folder = folder;
    this.#opened = this.#open();
    // The server lets a chat go with the link of who has it open.
    this.#stopLinks = client.onNewLink(() => {
      if (this.#threadId !== undefined) void this.#holdAgain(this.#threadId);
      else if (this.#linkLost) this.retry();
    });
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getState = (): SignInChatState => this.#state;

  /** Opens it once more, after it could not be. */
  retry(): void {
    if (!this.#closed) this.#opened = this.#open();
  }

  /** Settings lets it go, perhaps while it is still being opened. */
  close(): void {
    this.#closed = true;
    this.#stopLinks();
    this.#leave();
    this.store.dispose();
  }

  async loginProviders(): Promise<readonly LoginProvider[]> {
    return (await this.#request("get_login_providers", {})).providers;
  }

  async login(providerId: string): Promise<LoginResult> {
    const { toast } = this.store.getSnapshot();
    if (toast !== null) this.store.dismissToast(toast.id);
    try {
      return await this.#request("login", { providerId });
    } finally {
      this.store.clearSignIn();
    }
  }

  async cancelSignIn(): Promise<boolean> {
    return (await this.#request("cancel_sign_in", {})).cancelled;
  }

  providerAccounts(providerId: string): Promise<ProviderAccounts> {
    return this.#request("get_provider_accounts", { providerId });
  }

  logoutAccount(
    providerId: string,
    credentialId: number,
  ): Promise<ProviderAccounts & { readonly removed: boolean }> {
    return this.#request("logout_account", { providerId, credentialId });
  }

  async answer(id: string, answer: HostDialogAnswer): Promise<void> {
    await this.#chat().answer({ threadId: await this.#opened, id, answer });
    this.store.removeRequest(id);
  }

  #chat(): ChatSessionClient {
    return this.client.port(ChatSessionPort) as ChatSessionClient;
  }

  async #request<M extends ChatHostMethod>(
    method: M,
    params: ChatHostMethodMap[M]["params"],
  ): Promise<ChatHostMethodMap[M]["result"]> {
    const threadId = await this.#opened;
    return askOnce(this.client, method, (once) =>
      this.#chat().request({ threadId, method, params, ...once }),
    );
  }

  #open(): Promise<ThreadId> {
    this.#say(OPENING);
    const opened = this.#begin();
    // Who waits for it hears it too; nobody may.
    opened.catch((failure: unknown) => {
      this.#linkLost = failure instanceof LinkLost;
      this.#say({
        kind: "failed",
        problem: failure instanceof Error ? failure.message : String(failure),
      });
    });
    return opened;
  }

  async #begin(): Promise<ThreadId> {
    const { threadId } = await this.#chat().open({
      folderPath: this.#folder,
      start: "new",
      harness: this.#harness,
      apart: true,
    });
    this.#threadId = threadId;
    if (!this.#closed)
      this.#events = await this.client.subscribe(ChatSessionPort, "event", {
        scope: threadId,
        onEvent: (payload) => {
          this.store.apply(payload);
          if (payload.kind === "host_request" && isHostDialogRequest(payload.request))
            this.store.addRequest(payload.request);
        },
      });
    if (this.#closed) {
      this.#leave();
      throw new Error("Settings was closed.");
    }
    this.#say({ kind: "open" });
    return threadId;
  }

  async #holdAgain(threadId: ThreadId): Promise<void> {
    try {
      await this.#chat().open({ threadId });
      if (this.#closed) this.#leave();
    } catch (failure) {
      // Lost with this link too, the next one asks again.
      if (this.#closed || !notOpenOnServer(failure) || threadId !== this.#threadId) return;
      // The server ended it meanwhile, with what was asked in it.
      this.#leave();
      this.store.restoreRequests([], this.store.getSnapshot().requests);
      this.retry();
    }
  }

  #leave(): void {
    const threadId = this.#threadId;
    this.#threadId = undefined;
    void this.#events?.unsubscribe().catch(() => undefined);
    this.#events = undefined;
    if (threadId !== undefined)
      void this.#chat()
        .close({ threadId })
        .catch(() => undefined);
  }

  #say(state: SignInChatState): void {
    this.#state = state;
    if (!this.#closed) for (const listener of [...this.#listeners]) listener();
  }
}

const NOWHERE = (): (() => void) => () => undefined;

/** Settings' own chat with a program, for as long as what asks for it is on screen; null in its first frame. */
export function useSignInChat(
  client: AppClient,
  harness: string,
  folder: FolderPath,
): { readonly chat: SignInChat | null; readonly state: SignInChatState } {
  const [chat, setChat] = useState<SignInChat | null>(null);
  useEffect(() => {
    const opened = new SignInChat(client, harness, folder);
    setChat(opened);
    return () => opened.close();
  }, [client, harness, folder]);
  const state = useSyncExternalStore(
    chat?.subscribe ?? NOWHERE,
    chat?.getState ?? (() => OPENING),
    () => OPENING,
  );
  return { chat, state };
}
