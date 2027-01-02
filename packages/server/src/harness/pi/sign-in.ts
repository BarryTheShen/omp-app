/**
 * Signing in to pi's providers from a chat, and out again. pi asks its questions one by one; they come up in the chat, with
 * the page to open. The provider sends the browser back to this computer, which another device's cannot reach: the address
 * it ends on can be pasted instead.
 */
import { dirname } from "node:path";
import type { AuthInteraction, AuthPrompt } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { SignInLink } from "@omp-app/contracts/chat-host";
import type { ChatFrame, ChatMethods } from "../../chat-program/frame";
import type { OpenChat } from "../../chat-program/program";
import { signIns } from "./sign-ins";
import { deviceId, noteSignIn } from "./signed-in";

type SignInMethods = Required<
  Pick<
    ChatMethods,
    "get_login_providers" | "login" | "cancel_sign_in" | "get_provider_accounts" | "logout_account"
  >
>;

/** pi keeps one account for each provider. */
const THE_ONE = 1;

type Way = "oauth" | "api_key";
type Provider = NonNullable<ReturnType<ModelRuntime["getProvider"]>>;

/** How somebody can sign in to a provider: with an account of theirs, with a key they type in, or with either. */
const waysOf = ({ auth }: Provider): readonly { readonly way: Way; readonly name: string }[] => [
  ...(auth.oauth === undefined ? [] : [{ way: "oauth" as const, name: auth.oauth.name }]),
  // One without a sign-in of its own is a key pi would find in its environment.
  ...(auth.apiKey?.login === undefined
    ? []
    : [{ way: "api_key" as const, name: auth.apiKey.name }]),
];

const nameOf = ({ auth, name }: Provider): string => auth.oauth?.name ?? name;

/** `signedIn`: told once somebody signed in here. */
export function signInMethods(
  models: ModelRuntime,
  { frame, file }: OpenChat,
  signedIn: () => void,
): SignInMethods & { readonly stop: () => void } {
  // The folder of all chats: it holds one for each folder worked in.
  const root = (): string => dirname(dirname(file().path));
  let running: AbortController | undefined;
  const accounts = async (providerId: string): Promise<{ type: "oauth" | "api_key" } | undefined> =>
    (await models.listCredentials()).find((each) => each.providerId === providerId);
  return {
    stop: () => running?.abort(),
    get_login_providers: async () => {
      const signedIn = new Set(
        (await models.listCredentials()).map(({ providerId }) => providerId),
      );
      for (const id of signedIn) if (await signIns.isRefused(id)) signedIn.delete(id);
      return {
        providers: models
          .getProviders()
          .filter((provider) => waysOf(provider).length > 0)
          .map((provider) => ({
            id: provider.id,
            name: nameOf(provider),
            available: true,
            authenticated: signedIn.has(provider.id),
          })),
      };
    },
    login: async ({ providerId }) => {
      const provider = models.getProvider(providerId);
      const ways = provider === undefined ? [] : waysOf(provider);
      if (provider === undefined || ways.length === 0)
        throw new Error(`Unknown provider: ${providerId}`);
      if (running !== undefined) throw new Error("A sign-in is running already.");
      const stop = new AbortController();
      running = stop;
      const keys = new Set<string>();
      try {
        const device = await deviceId(root());
        const asking = asks(frame, nameOf(provider), stop, keys);
        const chosen =
          ways.length === 1
            ? ways[0]?.way
            : await asking.prompt({
                type: "select",
                message: `How do you want to sign in to ${provider.name}?`,
                options: ways.map(({ way, name }) => ({ id: way, label: name })),
              });
        await models.login(providerId, chosen as Way, asking, { getDeviceId: () => device });
      } catch (error) {
        if (!stop.signal.aborted) throw withoutKeys(error, keys);
        return { providerId, cancelled: true };
      } finally {
        running = undefined;
      }
      signIns.renewed(providerId);
      await noteSignIn(root(), providerId);
      signedIn();
      return { providerId, cancelled: false };
    },
    cancel_sign_in: async () => {
      running?.abort();
      return { cancelled: running !== undefined };
    },
    get_provider_accounts: async ({ providerId }) => {
      const account = await accounts(providerId);
      return {
        providerId,
        accounts: account === undefined ? [] : [listed(models, providerId, account.type)],
      };
    },
    logout_account: async ({ providerId }) => {
      const removed = (await accounts(providerId)) !== undefined;
      await models.logout(providerId);
      return { providerId, accounts: [], removed };
    },
  };
}

function listed(models: ModelRuntime, providerId: string, kind: Way) {
  const label = models.getProvider(providerId)?.name ?? providerId;
  const detail = kind === "api_key" ? "Signed in with a key" : "Signed in with an account";
  return { credentialId: THE_ONE, label, detail, kind, active: true };
}

/** A provider may say in its refusal what it was sent: a key goes into no chat and no log. */
function withoutKeys(error: unknown, keys: ReadonlySet<string>): Error {
  let words = error instanceof Error ? error.message : String(error);
  for (const key of keys) words = words.replaceAll(key, "…");
  return new Error(words);
}

/** A key as it was typed or pasted. pi would run one that begins with `!` as a command (`sign-ins.ts`). */
function keyIn(typed: string): string {
  const key = typed.trim();
  if (key === "") throw new Error("No key was entered.");
  if (key.startsWith("!")) throw new Error("A key cannot begin with an exclamation mark.");
  return key;
}

/**
 * pi's questions and pages, put to the person in the chat. A question that is not answered ends the sign-in. `keys` gets
 * each key that was given.
 */
function asks(
  frame: ChatFrame,
  name: string,
  stop: AbortController,
  keys: Set<string>,
): AuthInteraction {
  let page: SignInLink | undefined;
  const { emit, requests } = frame;
  const answerTo = async (prompt: AuthPrompt): Promise<string> => {
    const asked =
      prompt.type === "select"
        ? requests.send("ui.select", {
            title: prompt.message,
            options: prompt.options.map(({ label }) => label),
            optionDetails: prompt.options.map(({ description }) =>
              description === undefined ? {} : { description },
            ),
          })
        : requests.send("ui.input", {
            title: prompt.message,
            ...(prompt.placeholder === undefined ? {} : { placeholder: prompt.placeholder }),
            ...(page === undefined ? {} : { signIn: page }),
            ...(prompt.type === "secret" ? { secret: true as const } : {}),
          });
    // pi needs no answer any more: the browser came back by itself, or the sign-in was stopped.
    const over = AbortSignal.any([stop.signal, ...(prompt.signal ? [prompt.signal] : [])]);
    const { promise: ended, reject } = Promise.withResolvers<never>();
    const close = (): void => {
      requests.forget(asked.id);
      emit({ type: "ui_cancel", requestId: asked.id });
      reject(new Error("The question was closed."));
    };
    over.addEventListener("abort", close, { once: true });
    try {
      const answer = await Promise.race([asked.answer, ended]);
      if ("value" in answer) {
        if (prompt.type === "select")
          return prompt.options.find(({ label }) => label === answer.value)?.id ?? "";
        if (prompt.type !== "secret") return answer.value;
        const key = keyIn(answer.value);
        keys.add(key);
        return key;
      }
      stop.abort();
      throw new Error("The sign-in was cancelled.");
    } finally {
      over.removeEventListener("abort", close);
    }
  };
  return {
    signal: stop.signal,
    prompt: answerTo,
    notify: (event) => {
      if (event.type === "auth_url") {
        page = { url: event.url, name };
        emit({
          type: "ui_open_url",
          url: event.url,
          ...(event.instructions === undefined ? {} : { instructions: event.instructions }),
        });
      } else if (event.type === "device_code") {
        const url = event.verificationUriComplete ?? event.verificationUri;
        page = { url, name };
        emit({ type: "ui_open_url", url, instructions: `Enter the code ${event.userCode} there.` });
      } else emit({ type: "ui_notify", message: event.message, notifyType: "info" });
    },
  };
}
