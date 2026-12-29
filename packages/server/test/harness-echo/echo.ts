/**
 * A harness that answers with the words it was sent, one by one: it stands in for every harness but omp in the tests of
 * the server and of the apps. Its chats run on `src/chat-program/`, as a real one's do.
 *
 * - `read <file>` reads the file with a tool first, and answers with what is in it: also a skill's (`skill://<name>`). So
 *   does a message files came with.
 * - It says how many pictures came.
 * - `env <name>` is answered with what that variable is in its program.
 * - `call_tool <name> <arguments as JSON>` calls one of the app's own tools and answers with what came; `sub_tool` does so
 *   as a subagent of the chat would.
 * - `told <words>` is answered with the lines that have these words, of what the app tells every chat and of what the
 *   person wrote for theirs.
 * - `earlier` is answered with what was said to it before, as its model would be given it again; `recalled` with what the
 *   app recalled from other chats and gave with a message, as it stands in the chat's file.
 * - `run <command>` runs it by a call of the tool `bash` and is answered with what it printed.
 * - `about <subject>`, said first, gives the chat that name; `about nothing` has the asking for a name fail.
 * - `fail <reason>` fails for that reason; another try of it is answered.
 *
 * Where a test asks for it, it wants a sign-in first (`sign-in.ts`).
 *
 * Summed up, it holds that so many messages were, with what was asked to be kept.
 */
import { resolve } from "node:path";
import type {
  AssistantContent,
  AssistantMessage,
  ChatMessage,
  ChatModel,
  ToolCallContent,
  ToolResultMessage,
} from "@omp-app/contracts/chat";
import type { ChatHostMethod, QueuedMessage } from "@omp-app/contracts/chat-host";
import type { AppToolResult } from "../../src/chat-program/app-tool";
import type { ChatFile } from "../../src/chat-program/chat-file";
import { PROGRAM_METHODS } from "../../src/chat-program/commands";
import { forModel } from "../../src/chat-program/for-model";
import { withSkillPath } from "../../src/chat-program/instructions";
import { RECALLED } from "../../src/chat-program/memory";
import type { HarnessedChat, OpenChat } from "../../src/chat-program/program";
import type { Run } from "../../src/chat-program/turns";
import { renewThreadTools } from "../../src/chat-program/work-threads";
import { EchoSignIns, SIGN_IN_METHODS, WANTS_SIGN_IN } from "./sign-in";

export const ECHO = { harness: "echo", version: "1.0.0", features: ["secrets"] };
export const ECHO_METHODS: readonly ChatHostMethod[] = [
  ...PROGRAM_METHODS,
  "set_model",
  "get_model_menu",
  "set_thread_tools",
  "compact",
];

/** What it answers too where it wants a sign-in. */
export const ECHO_SIGN_IN_METHODS: readonly ChatHostMethod[] = [
  ...ECHO_METHODS,
  ...SIGN_IN_METHODS,
];

const MODELS: readonly [ChatModel, ...ChatModel[]] = [
  { provider: "echo", id: "plain", name: "Echo" },
  { provider: "echo", id: "loud", name: "Loud echo" },
  // Of a provider omp's chats use too, as a harness signed in to it with an account of its own has.
  { provider: "anthropic", id: "echo", name: "Echo of Anthropic" },
];
const PLAIN = MODELS[0];
const nameOf = ({ provider, id }: ChatModel): string => `${provider}/${id}`;

/** How long a word takes. */
const WORD_MS = Number(process.env.ECHO_WORD_MS ?? 5);

export function echoChat(chat: OpenChat): HarnessedChat {
  const { alone, frame, file, tools } = chat;
  /** The model the chat was last set to. */
  const model = (): ChatModel => {
    const set = file().entries.findLast((entry) => entry.type === "model_change");
    return MODELS.find((each) => nameOf(each) === set?.model) ?? PLAIN;
  };
  const signIns = process.env[WANTS_SIGN_IN] === undefined ? undefined : new EchoSignIns(chat);
  return {
    state: () => (signIns?.any === false ? {} : { model: model() }),
    answer: async (run) => {
      if (signIns?.any === false) throw new Error(signIns.missing);
      await new Answer(run, model(), { ...chat, file: file() }).give();
    },
    aside: async ({ text }) => {
      const [, subject = "none"] = /about (.+)/.exec(text) ?? [];
      if (subject === "nothing") throw new Error("nothing comes to mind");
      return `<title>${subject}</title>`;
    },
    leave: async (notice) => {
      file().append({ type: "custom_message", ...notice });
      const message = { role: "custom", ...notice, timestamp: Date.now() } as ChatMessage;
      frame.emit({ type: "message_end", message, messageId: crypto.randomUUID() });
    },
    ...(signIns === undefined ? {} : { outsideTheOrder: ["login", "cancel_sign_in"] }),
    methods: {
      set_model: async ({ provider, modelId }) => {
        const chosen = MODELS.find((each) => each.provider === provider && each.id === modelId);
        if (chosen === undefined) throw new Error(`Model not found: ${provider}/${modelId}`);
        file().append({ type: "model_change", model: nameOf(chosen) });
        frame.emit({ type: "config_update", model: chosen });
        return chosen;
      },
      get_model_menu: async () => ({
        models:
          signIns?.any === false
            ? []
            : MODELS.map(({ provider, id, name }) => ({ provider, modelId: id, name })),
        recent: [],
      }),
      ...signIns?.methods,
      set_thread_tools: async ({ tools: specs }) => ({ toolNames: renewThreadTools(tools, specs) }),
      compact: ({ customInstructions: kept }) =>
        alone(async () => {
          frame.emit({ type: "auto_compaction_start", reason: "threshold" });
          const { messageCount } = file();
          const summary = [`Messages: ${messageCount}`, ...(kept ? [`Kept: ${kept}`] : [])].join(
            "\n",
          );
          file().append({ type: "compaction", summary, tokensBefore: messageCount });
          frame.emit({ type: "auto_compaction_end", aborted: false, result: { summary } });
          return {};
        }),
    },
  };
}

/** The files a message came with, as their list names them (`src/chat-program/sent-files.ts`), or the one to read. */
function filesOf(text: string): string[] {
  const sent = [...text.matchAll(/^- `(.+)` \(.+\)$/gm)];
  const named = sent.length > 0 ? sent : [...text.matchAll(/^read (.+)$/g)];
  return named.map(([, path = ""]) => path);
}

/** What of the chat an answer is made with. */
type Chat = Omit<OpenChat, "file"> & { readonly file: ChatFile };

/** All that a model of the echo's would be told before the chat. */
const toldTo = ({ notes, instructions: { files, skills } }: Chat): string =>
  [
    notes,
    ...files.map(({ text }) => text),
    ...skills.filter(({ listed }) => listed).map((each) => `- ${each.name}: ${each.description}`),
  ].join("\n");

class Answer {
  readonly #run: Run;
  readonly #model: ChatModel;
  readonly #chat: Chat;
  /** What is still to be answered. */
  readonly #asked: QueuedMessage[];

  constructor(run: Run, model: ChatModel, chat: Chat) {
    this.#run = run;
    this.#model = model;
    this.#chat = chat;
    this.#asked = [...run.messages];
  }

  async give(): Promise<void> {
    const { background } = this.#run;
    if (background !== null)
      this.#chat.file.append({
        type: "custom_message",
        customType: RECALLED,
        content: background,
        display: false,
      });
    await this.#step();
    for (let asked = this.#asked.shift(); asked !== undefined; asked = this.#asked.shift()) {
      const { text, images = [] } = asked;
      const [, reason] = /^fail (.+)$/s.exec(text) ?? [];
      if (reason !== undefined && !this.#run.again) return this.#fail(reason);
      const said: string[] = [];
      const [, variable] = /^env (\w+)$/.exec(text) ?? [];
      if (variable !== undefined) said.push(`${variable}: ${process.env[variable] ?? "not there"}`);
      const [, words] = /^told (.+)$/.exec(text) ?? [];
      if (words !== undefined)
        said.push(
          ...toldTo(this.#chat)
            .split("\n")
            .filter((line) => line.includes(words)),
        );
      if (text === "earlier") said.push(...this.#earlier());
      if (text === "recalled") said.push(...this.#recalled());
      const [, agent, name, args] = /^(call|sub)_tool (\w+) (\{.*\})$/s.exec(text) ?? [];
      if (name !== undefined && args !== undefined)
        said.push(await this.#call(agent === "sub" ? "sub" : "main", name, JSON.parse(args)));
      const [, command] = /^run (.+)$/s.exec(text) ?? [];
      if (command !== undefined) said.push(await this.#runs(command));
      for (const file of filesOf(text)) said.push(await this.#read(file));
      if (said.length === 0) said.push(text);
      if (images.length > 0) said.push(`(pictures: ${images.length})`);
      await this.#say(said.join("\n\n"));
      await this.#step();
    }
  }

  async #step(): Promise<void> {
    this.#asked.push(...(await this.#run.step()));
  }

  #earlier(): string[] {
    const { messages, path } = this.#chat.file;
    return messages
      .flatMap((message) => (message.role === "user" ? [message.content] : []))
      .slice(0, -1)
      .flatMap((content) => (typeof content === "string" ? [] : content))
      .flatMap((part) => (part.type === "text" ? [forModel(part.text, path)] : []));
  }

  #recalled(): string[] {
    return this.#chat.file.entries.flatMap((entry) =>
      entry.type === "custom_message" && typeof entry.content === "string" ? [entry.content] : [],
    );
  }

  #reply(content: AssistantContent[], more: Partial<AssistantMessage> = {}): AssistantMessage {
    const output = content.length;
    return {
      role: "assistant",
      content,
      provider: this.#model.provider,
      model: this.#model.id,
      usage: {
        input: 1,
        output,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 1 + output,
        cost: { total: 0 },
      },
      stopReason: "stop",
      timestamp: Date.now(),
      ...more,
    };
  }

  #fail(errorMessage: string): void {
    const message = this.#reply([], { stopReason: "error", errorMessage });
    this.#run.emit({ type: "message_start", message });
    this.#run.emit({ type: "message_end", message });
  }

  async #say(asked: string): Promise<void> {
    const { emit, signal } = this.#run;
    const text = this.#model.id === "loud" ? asked.toUpperCase() : asked;
    // One time for the whole reply: a page knows it by that.
    const timestamp = Date.now();
    emit({ type: "message_start", message: this.#reply([], { timestamp }) });
    let said = "";
    for (const delta of text.split(/(?<=\s)/)) {
      await Bun.sleep(WORD_MS);
      signal.throwIfAborted();
      said += delta;
      const message = this.#reply([{ type: "text", text: said }], { timestamp });
      const assistantMessageEvent = {
        type: "text_delta" as const,
        contentIndex: 0,
        delta,
        partial: message,
      };
      emit({ type: "message_update", message, assistantMessageEvent });
    }
    emit({ type: "message_end", message: this.#reply([{ type: "text", text }], { timestamp }) });
  }

  /** What is in a file, read by a call of the app's `read` tool. */
  #read(path: string): Promise<string> {
    return this.#use("read", { path }, async () => {
      const { file, instructions } = this.#chat;
      const found = withSkillPath(path, instructions.skills);
      const text = await Bun.file(resolve(file.folder, found)).text();
      return { content: [{ type: "text", text }] };
    });
  }

  #runs(command: string): Promise<string> {
    return this.#use("bash", { command }, async () => {
      const { file, secrets } = this.#chat;
      const shell = Bun.spawn(["sh", "-c", secrets.filled(command)], {
        cwd: file.folder,
        stdout: "pipe",
      });
      return { content: [{ type: "text", text: await new Response(shell.stdout).text() }] };
    });
  }

  /** What one of the app's own tools answers. */
  #call(agent: "main" | "sub", name: string, args: Record<string, unknown>): Promise<string> {
    return this.#use(name, args, async () => {
      const tool = this.#chat.tools.find((each) => each.name === name);
      if (tool === undefined) throw new Error(`There is no tool ${name}.`);
      return tool.run(args, { agent, signal: this.#run.signal });
    });
  }

  /** Calls a tool, as the chat shows it, and gives the words it answered or failed with. */
  async #use(
    name: string,
    args: Record<string, unknown>,
    run: () => Promise<AppToolResult>,
  ): Promise<string> {
    const { emit } = this.#run;
    const call: ToolCallContent = {
      type: "toolCall",
      id: crypto.randomUUID(),
      name,
      arguments: args,
    };
    const reply = this.#reply([call], { stopReason: "toolUse" });
    emit({ type: "message_start", message: reply });
    emit({ type: "message_end", message: reply });
    await this.#step();
    const tool = { toolCallId: call.id, toolName: call.name };
    emit({ type: "tool_execution_start", ...tool, args });
    const { secrets } = this.#chat;
    const refusal = secrets.refusal(name, args, ["bash"]);
    const { isError, ...result } = await (refusal === null
      ? run()
      : Promise.reject(new Error(refusal))
    ).then(
      (given) => ({ ...secrets.hidden(given), isError: false }),
      (error: Error): AppToolResult & { isError: boolean } => ({
        content: [{ type: "text", text: error.message }],
        isError: true,
      }),
    );
    emit({ type: "tool_execution_end", ...tool, result, isError });
    const message: ToolResultMessage = {
      role: "toolResult",
      ...tool,
      ...result,
      isError,
      timestamp: Date.now(),
    };
    emit({ type: "message_start", message });
    emit({ type: "message_end", message });
    await this.#step();
    return result.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
  }
}
