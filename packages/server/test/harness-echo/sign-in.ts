/**
 * The echo as a program that wants a sign-in, for the tests that ask for it (`echoHarness`, `signIn`): until somebody has
 * signed in to one of its providers it has no model. Who is stands in one file of the person's, which a test may write.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type LoginProvider, noModelWords } from "@omp-app/contracts/chat-host";
import type { ChatMethods } from "../../src/chat-program/frame";
import type { OpenChat } from "../../src/chat-program/program";
import { watchFile } from "../../src/modules/A1/fs/file-watcher";

/** Set for a program that wants a sign-in. */
export const WANTS_SIGN_IN = "ECHO_SIGN_IN";
export const SIGN_IN_METHODS = [
  "get_login_providers",
  "login",
  "cancel_sign_in",
  "get_provider_accounts",
  "logout_account",
] as const;

/** A file that is there once somebody signed in, as old as that. */
export const echoSignIn = (home: string): string => join(home, ".echo-sign-in");

type Kind = "oauth" | "api_key";
const NAMES: Readonly<Record<string, string>> = {
  hills: "Hills",
  valleys: "Valleys",
};
const WAYS = ["With an account", "With a key"];

export class EchoSignIns {
  readonly #chat: OpenChat;
  readonly #file = echoSignIn(homedir());
  #cancel: (() => void) | undefined;

  constructor(chat: OpenChat) {
    this.#chat = chat;
    const changed = (): void => chat.frame.emit({ type: "model_changed" });
    watchFile(this.#file, changed, { onError: () => undefined });
    setImmediate(() => {
      if (!this.any) chat.frame.emit({ type: "notice", level: "warning", message: this.missing });
    });
  }

  readonly missing = noModelWords("Sign-in for Echo");

  get any(): boolean {
    return Object.keys(this.#signedIn()).length > 0;
  }

  #signedIn(): Record<string, Kind> {
    try {
      return JSON.parse(readFileSync(this.#file, "utf8"));
    } catch {
      return {};
    }
  }

  #keep(signedIn: Record<string, Kind>): void {
    writeFileSync(this.#file, JSON.stringify(signedIn));
  }

  #accounts(id: string) {
    const kind = this.#signedIn()[id];
    const [label = id] = [NAMES[id]];
    const detail = kind === "api_key" ? "Signed in with a key" : "Signed in with an account";
    return kind === undefined ? [] : [{ credentialId: 1, label, detail, kind, active: true }];
  }

  readonly methods: Pick<ChatMethods, (typeof SIGN_IN_METHODS)[number]> = {
    get_login_providers: async () => {
      const signedIn = this.#signedIn();
      const providers: LoginProvider[] = Object.entries(NAMES).map(([id, name]) => ({
        id,
        name,
        available: true,
        authenticated: signedIn[id] !== undefined,
      }));
      return { providers };
    },
    login: async ({ providerId }) => {
      const { emit, requests } = this.#chat.frame;
      const name = NAMES[providerId] ?? providerId;
      const stopped = new Promise<null>((resolve) => {
        this.#cancel = () => resolve(null);
      });
      const answerTo = async (asked: {
        readonly id: string;
        readonly answer: Promise<object>;
      }): Promise<string | null> => {
        const answer = await Promise.race([asked.answer, stopped]);
        if (answer === null) emit({ type: "ui_cancel", requestId: asked.id });
        return answer !== null && "value" in answer ? String(answer.value) : null;
      };
      const title = `How do you want to sign in to ${name}?`;
      const way = await answerTo(requests.send("ui.select", { title, options: WAYS }));
      const byKey = way === WAYS[1];
      const url = "https://example.com/sign-in";
      if (way !== null && !byKey) emit({ type: "ui_open_url", url });
      const given =
        way === null
          ? null
          : await answerTo(
              requests.send(
                "ui.input",
                byKey
                  ? { title: `Enter the ${name} key`, secret: true }
                  : { title: "Paste the code", signIn: { url, name } },
              ),
            );
      if (given === null) return { providerId, cancelled: true };
      this.#keep({ ...this.#signedIn(), [providerId]: byKey ? "api_key" : "oauth" });
      return { providerId, cancelled: false };
    },
    cancel_sign_in: async () => {
      this.#cancel?.();
      return { cancelled: true };
    },
    get_provider_accounts: async ({ providerId }) => ({
      providerId,
      accounts: this.#accounts(providerId),
    }),
    logout_account: async ({ providerId }) => {
      const { [providerId]: gone, ...rest } = this.#signedIn();
      this.#keep(rest);
      return { providerId, accounts: [], removed: gone !== undefined };
    },
  };
}
