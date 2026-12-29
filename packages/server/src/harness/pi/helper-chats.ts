/**
 * A pi chat's helpers as the app has a chat's helpers: each with a transcript beside the chat's file, told of while it
 * works, and stopped or written to from the app. They work while a call of the chat's waits for them (`helpers.ts`).
 */
import { readdirSync } from "node:fs";
import type { AgentSession, AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { AgentProgress } from "@omp-app/contracts/chat";
import type { ChatFile, NewEntry } from "../../chat-program/chat-file";
import type { ChatMethods } from "../../chat-program/frame";
import { type HelperEnd, HelperRoster } from "../../chat-program/helpers";
import type { OpenChat } from "../../chat-program/program";
import { HELPER_DONE } from "../../modules/A1/sessions/parser";
import { Cards, type PiMessage } from "./cards";
import { firstLine } from "./forms";
import { HELPER } from "./helpers";

/** The first part of each one's name. */
const NAME = "Helper-";
/** What stands before a helper's task where the plugin asks it (`runs/foreground/execution.js`). */
const ASKED = "Task: ";
/** The ends of its calls a report has. */
const RECENT_CALLS = 5;
/** What a helper came to, as the card of its call draws it (omp's `SingleResult`). */
export interface CameTo {
  readonly index: number;
  readonly id: string;
  readonly agent: string;
  readonly description: string;
  readonly exitCode: number;
  readonly aborted: boolean;
  readonly output: string;
  readonly error?: string;
  readonly tokens: number;
  readonly durationMs: number;
  readonly resolvedModel: string;
}

/** What a run came to whose last reply ended so; with any other it finished. */
const CAME_TO: Readonly<Record<string, HelperEnd>> = { aborted: "aborted", error: "failed" };

export class HelperChats {
  readonly #chat: OpenChat;
  readonly #roster: HelperRoster;
  /** Those that have begun and whose call still waits. */
  readonly #helpers = new Map<string, Helper>();
  /** By the call that waited for them, until its card asks what they came to. */
  readonly #ended = new Map<string, readonly Helper[]>();
  #beside: ChatFile | undefined;
  /** The number of the last one of this chat. */
  #last = 0;

  constructor(chat: OpenChat) {
    this.#chat = chat;
    this.#roster = new HelperRoster(chat.frame.emit);
  }

  /** Takes in the session of a helper that is about to begin; `call`: the chat's call that waits for it. */
  begins(session: AgentSession, call: string): void {
    const chat = this.#chat.file();
    if (chat !== this.#beside) {
      this.#beside = chat;
      this.#last = lastBeside(chat);
      this.#roster.clear();
    }
    this.#last += 1;
    const helper = new Helper(session, this.#roster, chat, this.#last, call);
    this.#helpers.set(helper.id, helper);
  }

  /** The call has its answer: whichever of its helpers still counts as at work was left. */
  over(call: string): void {
    const helpers = [...this.#helpers.values()].filter((helper) => helper.call === call);
    for (const helper of helpers) {
      helper.left();
      this.#helpers.delete(helper.id);
    }
    this.#ended.set(call, helpers);
  }

  /** What the helpers of a call that has just ended came to. */
  cameTo(call: string): readonly CameTo[] {
    const helpers = this.#ended.get(call) ?? [];
    this.#ended.delete(call);
    return helpers.map((helper) => helper.cameTo());
  }

  readonly replay = (): void => this.#roster.replayHelpers();

  readonly methods = {
    get_subagents: async () => ({ subagents: this.#chat.secrets.hidden(this.#roster.list()) }),
    set_subagent_subscription: async ({ level }) => {
      this.#roster.setLevel(level);
      return { level: this.#roster.level };
    },
    cancel_subagent: async ({ subagentId }) => {
      const helper = this.#working(subagentId);
      await helper?.session.abort();
      return { cancelled: helper !== undefined };
    },
    steer_subagent: async ({ subagentId, message }) => {
      const helper = this.#working(subagentId);
      if (helper === undefined) throw new Error(`${subagentId} does not work any more.`);
      await helper.session.sendUserMessage(message, { deliverAs: "steer" });
      return {};
    },
  } satisfies ChatMethods;

  #working(id: string): Helper | undefined {
    return this.#roster.working(id) === undefined ? undefined : this.#helpers.get(id);
  }
}

class Helper {
  readonly id: string;
  readonly session: AgentSession;
  readonly call: string;
  readonly #index: number;
  readonly #roster: HelperRoster;
  readonly #file: ChatFile;
  readonly #cards = new Cards();
  readonly #recentTools: AgentProgress["recentTools"] = [];
  #task = "";
  /** Its last reply. */
  #reply: Extract<PiMessage, { role: "assistant" }> | undefined;
  #status: HelperEnd = "aborted";
  #works = false;
  #began = 0;
  #took = 0;
  #currentTool: string | undefined;
  #toolCount = 0;
  #tokens = 0;
  #contextTokens: number | undefined;
  #cost = 0;

  constructor(
    session: AgentSession,
    roster: HelperRoster,
    chat: ChatFile,
    index: number,
    call: string,
  ) {
    this.id = `${NAME}${index}`;
    this.session = session;
    this.call = call;
    this.#index = index;
    this.#roster = roster;
    this.#file = chat.helper(this.id);
    this.#keep({ type: "session_init", agent: HELPER });
    this.#keep({ type: "model_change", model: this.#model });
    session.subscribe((event) => this.#hear(event));
  }

  left(): void {
    if (this.#works) this.#ends("aborted");
  }

  #hear(event: AgentSessionEvent): void {
    switch (event.type) {
      case "message_end":
        this.#said(event.message);
        return;
      case "tool_execution_start":
        this.#currentTool = this.#cards.call(event.toolName, event.args).name;
        this.#report();
        return;
      case "tool_execution_end":
        this.#cards.resultOf(event);
        this.#currentTool = undefined;
        this.#toolCount += 1;
        this.#recentTools.unshift({ endMs: Date.now() });
        this.#recentTools.splice(RECENT_CALLS);
        this.#report();
        return;
      case "compaction_end":
        if (event.result !== undefined) {
          const { summary, tokensBefore, usage } = event.result;
          this.#keep({ type: "compaction", summary, tokensBefore, harness: { usage } });
        }
        return;
      case "agent_settled":
        if (this.#works) this.#ends(CAME_TO[this.#reply?.stopReason ?? "aborted"] ?? "completed");
        return;
    }
  }

  #said(message: PiMessage): void {
    if (message.role !== "user" && message.role !== "assistant" && message.role !== "toolResult")
      return;
    this.#keep({ type: "message", message: this.#cards.shown(message) } as NewEntry);
    if (message.role === "user" && !this.#works) this.#begins(textOf(message));
    if (message.role !== "assistant") return;
    this.#reply = message;
    const { input, output, cacheWrite, totalTokens, cost } = message.usage;
    this.#tokens += input + output + cacheWrite;
    this.#cost += cost.total;
    if (totalTokens > 0) this.#contextTokens = totalTokens;
    this.#report();
  }

  /** What was said is in the file: it is the first of a run. */
  #begins(asked: string): void {
    this.#works = true;
    this.#began ||= Date.now();
    this.#task ||= asked.startsWith(ASKED) ? asked.slice(ASKED.length) : asked;
    this.#roster.lifecycle({ ...this.#named(), id: this.id, status: "started" });
    this.#report();
  }

  #ends(status: HelperEnd): void {
    this.#works = false;
    this.#status = status;
    this.#took = Date.now() - this.#began;
    if (status === "completed") this.#keep({ type: "custom", customType: HELPER_DONE });
    this.#roster.lifecycle({ ...this.#named(), id: this.id, status });
  }

  cameTo(): CameTo {
    const { errorMessage } = this.#reply ?? {};
    return {
      index: this.#index,
      id: this.id,
      agent: HELPER,
      description: firstLine(this.#task),
      exitCode: this.#status === "completed" ? 0 : 1,
      aborted: this.#status === "aborted",
      output: this.#reply === undefined ? "" : textOf(this.#reply),
      ...(this.#status === "failed" && errorMessage !== undefined ? { error: errorMessage } : {}),
      tokens: this.#tokens,
      durationMs: this.#took,
      resolvedModel: this.#model,
    };
  }

  #named() {
    return {
      index: this.#index,
      agent: HELPER,
      agentSource: "bundled" as const,
      description: firstLine(this.#task),
      parentToolCallId: this.call,
      sessionFile: this.#file.path,
    };
  }

  #report(): void {
    if (!this.#works) return;
    const { description, ...named } = this.#named();
    const contextWindow = this.session.model?.contextWindow;
    this.#roster.progress({
      ...named,
      task: description,
      progress: {
        id: this.id,
        agentSource: named.agentSource,
        status: "running",
        description,
        ...(this.#currentTool === undefined ? {} : { currentTool: this.#currentTool }),
        recentTools: [...this.#recentTools],
        toolCount: this.#toolCount,
        tokens: this.#tokens,
        ...(this.#contextTokens === undefined ? {} : { contextTokens: this.#contextTokens }),
        ...(contextWindow === undefined ? {} : { contextWindow }),
        cost: this.#cost,
        durationMs: Date.now() - this.#began,
        resolvedModel: this.#model,
      },
    });
  }

  /** As the app names a model with its level. */
  get #model(): string {
    const { model, thinkingLevel } = this.session;
    return `${model?.provider}/${model?.id}${thinkingLevel === "off" ? "" : `:${thinkingLevel}`}`;
  }

  #keep(entry: NewEntry | { readonly type: "session_init"; readonly agent: string }): void {
    this.#file.append(entry as NewEntry);
  }
}

/** The number of the last helper the chat had in its earlier runs. */
function lastBeside({ helpers }: ChatFile): number {
  let names: string[] = [];
  try {
    names = readdirSync(helpers);
  } catch {
    // None so far.
  }
  return Math.max(0, ...names.map((name) => Number(/^Helper-(\d+)\.jsonl$/.exec(name)?.[1] ?? 0)));
}

const textOf = ({ content }: Extract<PiMessage, { role: "user" | "assistant" }>): string =>
  typeof content === "string"
    ? content
    : content.map((part) => (part.type === "text" ? part.text : "")).join("");
