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

export function signInMethods(models: ModelRuntime, { frame, file }: OpenChat): SignInMethods {
  // The folder of all chats: it holds one for each folder worked in.
  const root = (): string => dirname(dirname(file().path));
  let running: AbortController | undefined;
  const accounts = async (providerId: string): Promise<{ type: "oauth" | "api_key" } | undefined> =>
    (await models.listCredentials()).find((each) => each.providerId === providerId);
  return {
    get_login_providers: async () => {
      const signedIn = new Set(
        (await models.listCredentials()).map(({ providerId }) => providerId),
      );
      for (const id of signedIn) if (await signIns.isRefused(id)) signedIn.delete(id);
      return {
        providers: models
          .getProviders()
          .filter(({ auth }) => auth.oauth !== undefined)
          .map(({ id, name, auth }) => ({
            id,
            name: auth.oauth?.name ?? name,
            available: true,
            authenticated: signedIn.has(id),
          })),
      };
    },
    login: async ({ providerId }) => {
      const provider = models.getProvider(providerId);
      if (provider?.auth.oauth === undefined) throw new Error(`Unknown provider: ${providerId}`);
      if (running !== undefined) throw new Error("A sign-in is running already.");
      const stop = new AbortController();
      running = stop;
      try {
        const device = await deviceId(root());
        await models.login(providerId, "oauth", asks(frame, provider.auth.oauth.name, stop), {
          getDeviceId: () => device,
        });
      } catch (error) {
        if (!stop.signal.aborted) throw error;
        return { providerId, cancelled: true };
      } finally {
        running = undefined;
      }
      await noteSignIn(root(), providerId);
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

function listed(models: ModelRuntime, providerId: string, kind: "oauth" | "api_key") {
  const label = models.getProvider(providerId)?.name ?? providerId;
  return { credentialId: THE_ONE, label, detail: label, kind, active: true };
}

/** pi's questions and pages, put to the person in the chat. A question that is not answered ends the sign-in. */
function asks(frame: ChatFrame, name: string, stop: AbortController): AuthInteraction {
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
      if ("value" in answer)
        return prompt.type === "select"
          ? (prompt.options.find(({ label }) => label === answer.value)?.id ?? "")
          : answer.value;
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
