/**
 * A chat's name says what the chat is about. omp makes it an order of its first task, with an icon and a code word ("🧪 JOBS: Fix
 * the retry queue"), and gives it anew with each new to-do list, so a chat that stays was always called after its latest
 * job. Here it is named after its subject with its first message, and once more when it turns out to be one that stays
 * (`LastingName`); that name it keeps.
 */
import { canCacheTurnEndSideTurn } from "@oh-my-pi/pi-catalog/compat/side-turn-cache";
import type { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import {
  discoverTitleSystemPromptFile,
  resolvePromptInput,
} from "@oh-my-pi/pi-coding-agent/system-prompt";
import { normalizeGeneratedTitle } from "@oh-my-pi/pi-coding-agent/tiny/text";
import { cfgTitleRefreshOnReplan } from "@oh-my-pi/pi-coding-agent/utils/title-settings";
import { CHAT_NAME_PROMPT } from "../chat-program/chat-name";

/**
 * What omp's title model is told in place of omp's own words (`title-system.md`); the input and the reply's form are omp's.
 * The person's own `TITLE_SYSTEM.md` where there is one, as on omp's terminal.
 */
export async function chatNamePrompt(cwd: string): Promise<string> {
  const own = await resolvePromptInput(discoverTitleSystemPromptFile(cwd), "title system prompt");
  return own === undefined || own.trim() === "" ? CHAT_NAME_PROMPT : own;
}

/** A name stays while the work in the chat changes, unless the person set omp to give it anew. */
export function keepNames(settings: Settings): void {
  if (!cfgTitleRefreshOnReplan.isConfigured(settings))
    cfgTitleRefreshOnReplan.override(settings, false);
}

/**
 * A chat from before omp named the app's chats (#2798): named once from its conversation when its process starts, as
 * omp's `/rename` without a title names one, and saved as an automatic title. Nothing under `PI_NO_TITLE` (omp names
 * nothing then), nothing for a named chat, and nothing for a new one: `renameTitle` finds no conversation there, and omp
 * names it from its first message.
 */
export async function nameUntitledChat(session: AgentSession): Promise<void> {
  if (Bun.env.PI_NO_TITLE || session.sessionName) return;
  const title = await session.renameTitle();
  if (typeof title === "string" && !session.sessionName)
    await session.setSessionName(title, "auto");
}

/** A chat that goes on this long after it was begun is one that stays: on another day, as a rule. */
export const STAYS_AFTER_MS = 20 * 60 * 60 * 1_000;
const ASK_TIMEOUT_MS = 60_000;

const askForLastingName = (name: string, begun: number): string => `<title-request>
Session UI request, not from the user. NEVER go on with any work here, and call no tool.
The user has kept this chat since ${new Date(begun).toISOString().slice(0, 10)} and goes on using it. Give it the name it keeps from now on: what the chat is for, not what it is doing at the moment.
- 2 to 5 words, as the user would say it when telling somebody where to ask: an area, a subject or a thing.
- It covers everything the user has asked for here, earlier parts that only a summary still tells of included. The latest request is one example of it, never the name.
- A noun phrase in sentence case, in the language the user writes in: no verb at its head, no icon, code word, colon, quotes or full stop.
- Its name now is "${name}". Give that again if it says all this already.
Output exactly one line: \`<title>Network at home</title>\` (your own name).
</title-request>`;

type NamedSession = Pick<
  AgentSession,
  "model" | "sessionId" | "sessionName" | "setSessionName" | "runEphemeralTurn"
> & {
  readonly sessionManager: Pick<AgentSession["sessionManager"], "getHeader" | "titleSource">;
};

/**
 * Gives a chat that stays the name it keeps, wide enough for all that was asked in it: once, as its reply ends (`settled`),
 * by its own model, which knows the whole chat and still has it cached. It is saved as the person's, so nothing
 * changes it but them; a name of theirs is never touched.
 */
export class LastingName {
  readonly #session: NamedSession;
  readonly #now: () => number;
  /** The session it asked for already: one try as long as the chat's program runs. */
  #askedFor: string | null = null;

  constructor(session: NamedSession, now: () => number = Date.now) {
    this.#session = session;
    this.#now = now;
  }

  async settled(): Promise<void> {
    const { model, sessionId, sessionManager, sessionName } = this.#session;
    if (Bun.env.PI_NO_TITLE || this.#askedFor === sessionId) return;
    if (!sessionName || sessionManager.titleSource !== "auto") return;
    const begun = Date.parse(sessionManager.getHeader()?.timestamp ?? "");
    if (!(this.#now() - begun >= STAYS_AFTER_MS)) return;
    // Without the cache the question would cost the whole chat once more.
    if (model === undefined || !canCacheTurnEndSideTurn(model)) return;
    this.#askedFor = sessionId;
    const { replyText } = await this.#session.runEphemeralTurn({
      promptText: askForLastingName(sessionName, begun),
      purpose: "title-fork",
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    });
    const name = normalizeGeneratedTitle(/<title>([^<\n]+)<\/title>/i.exec(replyText)?.[1]);
    // The person may have named it meanwhile.
    if (name === null || this.#session.sessionId !== sessionId) return;
    if (sessionManager.titleSource !== "auto") return;
    await this.#session.setSessionName(name, "user");
  }
}
