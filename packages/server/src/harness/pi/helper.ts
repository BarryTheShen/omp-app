/**
 * One of a pi chat's helpers at work: a session of pi's own in this program, made from its transcript beside the chat's
 * file and written there as the chat's own is. It lasts from its start, or from a message that wakes it, to its end; one
 * that is woken is another of these, made from the same transcript, also under the chat's next program.
 */
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type {
  AgentSession,
  AgentSessionEvent,
  ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import type { AgentProgress } from "@omp-app/contracts/chat";
import type { Browser } from "../../chat-program/browser/browser";
import { browserTools } from "../../chat-program/browser/tools";
import type { ChatFile, NewEntry } from "../../chat-program/chat-file";
import type { HelperEnd, HelperHead, HelperRoster } from "../../chat-program/helpers";
import type { Skill } from "../../chat-program/instructions";
import { onlyServers } from "../../chat-program/mcp";
import type { OpenChat } from "../../chat-program/program";
import { HELPER_DONE } from "../../modules/A1/sessions/parser";
import { ofTheApp } from "./app-tools";
import { Cards, type PiMessage } from "./cards";
import { Journal } from "./journal";
import { hasTool } from "./kinds";
import { McpTools } from "./mcp";
import type { OfAHelper, PiSession } from "./session";

/** The kind of a helper that is of none the person wrote, by the name the app shows: omp's for the same. */
export const HELPER = "task";
/** The ends of its calls a report has. */
const RECENT_CALLS = 5;
/** What a run came to whose last reply ended so; with any other it finished. */
const CAME_TO: Readonly<Record<string, HelperEnd>> = { aborted: "aborted", error: "failed" };

/** With what a helper asks. */
export interface Asks {
  readonly model: NonNullable<AgentSession["model"]>;
  readonly thinkingLevel: ThinkingLevel;
}

/** What a helper has done and used, as the views show it. */
export type Counts = Pick<AgentProgress, "toolCount" | "tokens" | "cost" | "durationMs">;

export interface HelperOptions extends OfAHelper {
  readonly id: string;
  /** Its place among the chat's helpers. */
  readonly index: number;
  /** The chat's call that started it; one that is woken has none. */
  readonly call?: string;
  /** What one that is woken had come to: it goes on counting from there. */
  readonly before?: Counts;
  readonly chat: OpenChat;
  readonly roster: HelperRoster;
  /** Makes pi's session of its file; `hook`: where it takes part in pi's work. */
  readonly open: (helper: OfAHelper, hook: (pi: ExtensionAPI) => void) => Promise<PiSession>;
  /** Makes a call of its ready to run, or says why it may not. `skills`: those it has. */
  readonly ready: (tool: string, args: unknown, skills: readonly Skill[]) => Refused | undefined;
}

/** A call that does not run, and why: for the agent. */
export interface Refused {
  readonly block: true;
  readonly reason: string;
}

export class Helper {
  readonly id: string;
  readonly file: ChatFile;
  readonly #of: HelperOptions;
  readonly #cards = new Cards();
  readonly #mcpTools: McpTools;
  /** With tabs of its own, which are closed once it is over. */
  readonly #browser: Browser | undefined;
  #closing: Promise<void> | undefined;
  readonly #recentTools: AgentProgress["recentTools"] = [];
  /** Settled once it may ask its model for the first time: only so many helpers work at once. */
  readonly #turn = Promise.withResolvers<void>();
  /** It is ready to work, or fails where pi could make no session for it. */
  readonly opened: Promise<void>;
  #over: Promise<HelperEnd> | undefined;
  #session!: AgentSession;
  #journal!: Journal;
  #waits = true;
  /** Fired by its stop. */
  readonly #stopped = new AbortController();
  #left = false;
  /** Its last reply. */
  #reply: Extract<PiMessage, { role: "assistant" }> | undefined;
  #failure: string | undefined;
  #began = Date.now();
  #currentTool: string | undefined;
  readonly #before: Counts;
  #toolCount = 0;
  #tokens = 0;
  #contextTokens: number | undefined;
  #cost = 0;

  constructor(of: HelperOptions) {
    this.id = of.id;
    this.file = of.file;
    this.#of = of;
    this.#before = of.before ?? { toolCount: 0, tokens: 0, cost: 0, durationMs: 0 };
    const { mcpServers, browser, file, secrets } = of.chat;
    const servers = of.kind?.servers;
    this.#mcpTools = new McpTools({
      servers: servers === undefined ? mcpServers : onlyServers(mcpServers, servers),
      file,
      hidden: secrets.hidden,
      // Of a server that wants a sign-in the person hears once: the chat says it as its next run begins.
      notice: () => undefined,
    });
    this.#browser = browser?.beside();
    this.opened = this.#open();
  }

  /** The chat's program ended with it, or the chat did: its end is told to nobody. */
  get left(): boolean {
    return this.#left;
  }

  /** When it began, in ms. */
  get began(): number {
    return this.#began;
  }

  get tookMs(): number {
    return Date.now() - this.#began;
  }

  /** What it came to, in all its runs. */
  get counts(): Counts {
    const { toolCount, tokens, cost, durationMs } = this.#before;
    return {
      toolCount: toolCount + this.#toolCount,
      tokens: tokens + this.#tokens,
      cost: cost + this.#cost,
      durationMs: durationMs + this.tookMs,
    };
  }

  /** Why it failed. */
  get error(): string | undefined {
    return this.#failure ?? this.#reply?.errorMessage;
  }

  /** Does what it is told, until it is done, fails or is stopped. */
  work(text: string): Promise<HelperEnd> {
    this.#over = this.#work(text);
    return this.#over;
  }

  /** It may begin. */
  begin(): void {
    if (!this.#waits) return;
    this.#waits = false;
    this.#turn.resolve();
    this.#report();
  }

  /** Says something to it: it reads that at its next step. */
  async tell(text: string): Promise<void> {
    await this.opened;
    await this.#session.sendUserMessage(text, { deliverAs: "steer" });
  }

  async stop(): Promise<void> {
    this.#stopped.abort();
    await this.opened;
    this.begin();
    await this.#session.abort();
    await this.#over;
  }

  /** Stops it as its chat's program ends: its transcript ends where it stood, and the next program finds that it does. */
  async leave(): Promise<void> {
    this.#left = true;
    await this.stop();
    await this.#closing;
  }

  async #open(): Promise<void> {
    const { file, open, kind } = this.#of;
    const { session, manager, given } = await open(this.#of, (pi) => this.#hook(pi));
    this.#session = session;
    this.#journal = new Journal(file, manager, given);
    if (file.entries.length === 0)
      this.#keep({ type: "session_init", agent: kind?.name ?? HELPER });
    session.subscribe((event) => this.#hear(event));
    await session.bindExtensions({});
    this.#journal.keep();
    await this.#mcpTools.take(this.#stopped.signal);
    // By what it may have, not by what it may not: whatever tool there will be, it has it only if its kind names it.
    if (kind !== undefined)
      session.setActiveToolsByName(
        session.getActiveToolNames().filter((name) => hasTool(kind, name)),
      );
  }

  async #work(text: string): Promise<HelperEnd> {
    await this.opened;
    this.#began = Date.now();
    this.#of.roster.lifecycle({ ...this.#named(), id: this.id, status: "started" });
    this.#report();
    try {
      await this.#session.prompt(text, {
        expandPromptTemplates: false,
        // Stopped while pi made ready: until now there was nothing in it to stop.
        preflightResult: () => {
          if (this.#stopped.signal.aborted) void this.#session.abort();
        },
      });
    } catch (error) {
      this.#failure = error instanceof Error ? error.message : String(error);
    }
    const status =
      this.#failure === undefined
        ? (CAME_TO[this.#reply?.stopReason ?? "aborted"] ?? "completed")
        : "failed";
    if (!this.#left) {
      this.#journal.keep();
      if (status === "completed") this.#keep({ type: "custom", customType: HELPER_DONE });
      this.#of.roster.lifecycle({ ...this.#named(), id: this.id, status });
    }
    await this.#session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    this.#session.dispose();
    // Not waited for: what it found does not depend on a browser that may be far away.
    this.#closing = this.#browser?.end();
    return status;
  }

  /** It is held where the chat is: before a request (`openModels`) and before a tool. */
  #hook(pi: ExtensionAPI): void {
    const { hold, secrets } = this.#of.chat;
    this.#mcpTools.register(pi);
    if (this.#browser !== undefined)
      for (const tool of browserTools(this.#browser)) pi.registerTool(ofTheApp(tool, "sub"));
    pi.on("context", () => this.#turn.promise);
    pi.on("tool_call", async ({ toolName, input }, { signal }) => {
      await hold(signal);
      return this.#of.ready(toolName, input, this.#of.instructions.skills);
    });
    hideResults(pi, secrets.hidden);
    // After a stop pi still sums up what is over its limit, for a request that never comes.
    pi.on("session_before_compact", () => ({ cancel: this.#stopped.signal.aborted }));
  }

  #hear(event: AgentSessionEvent): void {
    if (this.#left) return;
    this.#journal.keep();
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
    }
  }

  #said(message: PiMessage): void {
    if (message.role !== "user" && message.role !== "assistant" && message.role !== "toolResult")
      return;
    this.#keep({ type: "message", message: this.#cards.shown(message) } as NewEntry);
    this.#journal.wrote(message);
    if (message.role !== "assistant") return;
    this.#reply = message;
    const { input, output, cacheWrite, totalTokens, cost } = message.usage;
    this.#tokens += input + output + cacheWrite;
    this.#cost += cost.total;
    if (totalTokens > 0) this.#contextTokens = totalTokens;
    this.#report();
    // What it uses counts to its chat's part of the person's limits.
    if (totalTokens > 0)
      this.#of.chat.frame.emit({
        type: "subagent_spend",
        provider: message.provider,
        cost: cost.total,
        tokens: totalTokens,
      });
  }

  #named() {
    const { index, call, kind } = this.#of;
    return {
      index,
      agent: kind?.name ?? HELPER,
      agentSource: kind?.source ?? ("bundled" as const),
      description: this.file.title,
      ...(call === undefined ? {} : { parentToolCallId: call }),
      sessionFile: this.file.path,
    };
  }

  #report(): void {
    if (this.#of.roster.working(this.id) === undefined) return;
    const { description, ...named } = this.#named();
    const { contextWindow } = this.#of.asks.model;
    this.#of.roster.progress({
      ...named,
      task: description,
      progress: {
        id: this.id,
        agentSource: named.agentSource,
        status: this.#waits ? "pending" : "running",
        description,
        ...(this.#currentTool === undefined ? {} : { currentTool: this.#currentTool }),
        recentTools: [...this.#recentTools],
        ...this.counts,
        ...(this.#contextTokens === undefined ? {} : { contextTokens: this.#contextTokens }),
        contextWindow,
        resolvedModel: this.#model,
      },
    });
  }

  /** As the app names a model with its level. */
  get #model(): string {
    const { model, thinkingLevel } = this.#session;
    return `${model?.provider}/${model?.id}${thinkingLevel === "off" ? "" : `:${thinkingLevel}`}`;
  }

  #keep(entry: NewEntry | HelperHead): void {
    this.file.append(entry as NewEntry);
  }
}

/** As the file has it a tool's result is hidden: a session that goes on from there is to ask the same. */
export function hideResults(pi: ExtensionAPI, hide: OpenChat["secrets"]["hidden"]): void {
  pi.on("tool_result", ({ content, details, structuredContent }) => {
    const given = { content, details, structuredContent };
    const hidden = hide(given);
    return hidden === given ? undefined : hidden;
  });
}
