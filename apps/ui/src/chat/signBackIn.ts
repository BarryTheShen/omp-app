import {
  type LoginProvider,
  type LoginResult,
  type ProviderAccounts,
  providerWord,
  type SignedOut,
  signedOutOf,
} from "@omp-app/contracts/chat-host";
import { OMP } from "../ompName";
import type { ChatStore } from "./store";

/** The chat a sign-in runs in: the web's controller, or the phone's chat. */
interface SigningChat {
  readonly store: Pick<ChatStore, "getSnapshot" | "toast">;
  loginProviders(): Promise<readonly LoginProvider[]>;
  providerAccounts(providerId: string): Promise<ProviderAccounts>;
  login(providerId: string): Promise<LoginResult>;
  closeNotice(id: number): void;
}

/** omp's provider a row calls by `name`; undefined for one without a sign-in page. */
const providerOf = async (chat: SigningChat, name: string): Promise<LoginProvider | undefined> =>
  (await chat.loginProviders()).find(
    (each) => each.id === name || providerWord(each.id, each.name) === name,
  );

/**
 * Whether the sign-in a row says is missing still is: someone may have signed in since, from another chat, Settings or
 * omp's terminal, or the chat may be on another provider's model by now.
 */
export async function stillSignedOut(chat: SigningChat, what: SignedOut): Promise<boolean> {
  const provider = await providerOf(chat, what.name);
  if (provider === undefined) return true;
  const { account } = what;
  if (account !== undefined) {
    const { accounts } = await chat.providerAccounts(provider.id);
    return !accounts.some(({ detail }) => detail.includes(account));
  }
  const model = chat.store.getSnapshot().model;
  return !provider.authenticated && (model === null || model.provider === provider.id);
}

/**
 * Signs in again to the provider a row says is signed out (`SignedOut`), by its name there; once it is, the notices that
 * said so go. Answers whether it is signed in now: a sign-in can be cancelled.
 */
export async function signBackIn(chat: SigningChat, name: string): Promise<boolean> {
  const provider = await providerOf(chat, name);
  if (provider === undefined)
    throw new Error(
      `There is no sign-in page for ${name}: its key is set in Settings, under ${OMP}.`,
    );
  if ((await chat.login(provider.id)).cancelled) return false;
  for (const notice of chat.store.getSnapshot().notices)
    if (signedOutOf(notice.text)?.name === name) chat.closeNotice(notice.id);
  chat.store.toast(`Signed in to ${name}.`, "success");
  return true;
}
