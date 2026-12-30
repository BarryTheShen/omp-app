import {
  type LoginProvider,
  type LoginResult,
  type McpReauthResult,
  type ProviderAccounts,
  providerWord,
  type SignedOut,
  signedOutOf,
} from "@omp-app/contracts/chat-host";
import type { ChatStore } from "./store";

/** The chat a sign-in runs in: the web's controller, or the phone's chat. */
interface SigningChat {
  readonly store: Pick<ChatStore, "getSnapshot" | "toast">;
  loginProviders(): Promise<readonly LoginProvider[]>;
  providerAccounts(providerId: string): Promise<ProviderAccounts>;
  login(providerId: string): Promise<LoginResult>;
  mcpReauth(name: string): Promise<McpReauthResult>;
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
  // The chat says it once, as it finds it so.
  if (what.mcp) return true;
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
 * Signs in again to the provider, or the MCP server (`mcp`), a row says is signed out (`SignedOut`), by its name there;
 * once it is, the notices that said so go. Answers whether it is signed in now: a sign-in can be cancelled.
 */
export async function signBackIn(
  chat: SigningChat,
  name: string,
  mcp: boolean = false,
): Promise<boolean> {
  if (mcp) {
    const { cancelled, status } = await chat.mcpReauth(name);
    if (cancelled) return false;
    if (status === "disconnected") throw new Error("it did not connect.");
    signedIn(chat, name, true);
    return true;
  }
  const provider = await providerOf(chat, name);
  if (provider === undefined)
    // Each program's sign-ins stand there, so it holds for a chat on any.
    throw new Error(
      `There is no sign-in page for ${name}: its key is set in Settings, under Providers.`,
    );
  if ((await chat.login(provider.id)).cancelled) return false;
  signedIn(chat, name, false);
  return true;
}

function signedIn(chat: SigningChat, name: string, mcp: boolean): void {
  for (const notice of chat.store.getSnapshot().notices) {
    const said = signedOutOf(notice.text);
    if (said?.name === name && (said.mcp ?? false) === mcp) chat.closeNotice(notice.id);
  }
  chat.store.toast(`Signed in to ${name}.`, "success");
}
