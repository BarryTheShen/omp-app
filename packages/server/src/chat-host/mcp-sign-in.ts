/**
 * Signing in to an MCP server for a chat of another harness, as an omp chat's `mcp_reauth` does (`loop.ts`), in the steps
 * that such a chat's program asks for (`McpSignInRequest`).
 */

import {
  findMcpServerForAuth,
  reauthorizeMcpServer,
} from "@oh-my-pi/pi-coding-agent/mcp/oauth-reauth";
import { cfgMcpEnableProjectConfig } from "@oh-my-pi/pi-coding-agent/mcp/settings";
import type { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import type { McpSignInAnswer, McpSignInRequest } from "@omp-app/contracts/chat-host";
import type { McpFolder } from "./mcp-folder";
import { SignIn } from "./sign-in";

interface Running {
  readonly signIn: SignIn;
  /** The address the browser ended on, given by the person. */
  readonly paste: (address: string) => void;
  /** How the server stands once the sign-in is over; null when it was cancelled. */
  readonly over: Promise<McpSignInAnswer["status"]>;
}

export class McpSignIns {
  readonly #auth: AuthStorage;
  readonly #rereadAll: () => Promise<void>;
  readonly #running = new Map<string, Running>();

  constructor(auth: AuthStorage, rereadAll: () => Promise<void>) {
    this.#auth = auth;
    this.#rereadAll = rereadAll;
  }

  async step(
    path: string,
    folder: McpFolder,
    { name, step, address }: McpSignInRequest,
  ): Promise<McpSignInAnswer> {
    const key = `${path}\0${name}`;
    if (step === "begin") {
      this.#running.get(key)?.signIn.cancel();
      return this.#begin(key, path, folder, name);
    }
    const running = this.#running.get(key);
    if (running === undefined) throw new Error("This sign-in is over. Start it again.");
    if (step === "address") running.paste(address ?? "");
    if (step === "cancel") running.signIn.cancel();
    return step === "finish" ? { status: await running.over } : {};
  }

  async #begin(key: string, path: string, folder: McpFolder, name: string) {
    const mcpManager = await folder.manager();
    const found = await findMcpServerForAuth(name, path, mcpManager, {
      preferManager: true,
      enableProjectConfig: cfgMcpEnableProjectConfig.get(folder.settings),
    });
    if (found === null) throw new Error(`Server "${name}" not found.`);
    if (found.disabled === true)
      throw new Error(`The MCP server ${name} is off. Turn it on in Settings first.`);
    const page = Promise.withResolvers<NonNullable<McpSignInAnswer["page"]>>();
    const pasted = Promise.withResolvers<string>();
    const signIn = new SignIn(
      {
        // The chat's program asks; the browser may come back by itself before anyone answers.
        input: (_title, _placeholder, { signal } = {}) =>
          Promise.race([
            pasted.promise,
            new Promise<undefined>((resolve) =>
              signal?.addEventListener("abort", () => resolve(undefined), { once: true }),
            ),
          ]),
      },
      name,
    );
    const work = reauthorizeMcpServer(name, found, {
      authStorage: this.#auth,
      mcpManager,
      cwd: path,
      signal: signIn.signal,
      silent: true,
      onAuth: ({ url, instructions }) => {
        signIn.opened(url);
        page.resolve({ url, ...(instructions === undefined ? {} : { instructions }) });
      },
      onManualCodeInput: (signal) => signIn.ask("", undefined, signal),
    });
    const over = signIn.run(work).then(async ({ cancelled }) => {
      if (cancelled) return null;
      const status = await folder.signedIn(name);
      // The other folders' chats have the same sign-in.
      void this.#rereadAll().catch(() => undefined);
      return status;
    });
    const running = { signIn, paste: pasted.resolve, over };
    this.#running.set(key, running);
    void over
      .catch(() => undefined)
      .finally(() => {
        if (this.#running.get(key) === running) this.#running.delete(key);
      });
    // Over before there was a page: it failed, which is thrown here, or was cancelled.
    return Promise.race([
      page.promise.then((page) => ({ page })),
      over.then((status) => ({ status })),
    ]);
  }
}
