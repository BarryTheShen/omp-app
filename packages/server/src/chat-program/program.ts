/**
 * A chat as a process of its own, for every harness but omp: its link to the server, its file, its turns and its end. The
 * server starts it in the chat's folder with the folder of its harness's chats, and for one that goes on with its file.
 *
 * It ends once the server closes the link or hands it a signal: what runs is stopped then, and stands in the chat's file
 * as far as it came.
 */
import { dirname, join } from "node:path";
import type { ChatHostHello, ChatHostMethod } from "@omp-app/contracts/chat-host";
import { appNotes } from "./access-note";
import type { AppTool } from "./app-tool";
import { appTools } from "./app-tools";
import { Browser } from "./browser/browser";
import { browserTools } from "./browser/tools";
import { ChatFile, type Counting } from "./chat-file";
import { type AskAside, NameToKeep, nameAfterAnswer } from "./chat-name";
import { withCommands } from "./commands";
import { forModel } from "./for-model";
import { ChatFrame, type ChatMethods } from "./frame";
import { sumUpForAnother } from "./go-on";
import { type HelperKind, readKinds } from "./helper-kinds";
import { type Instructions, readInstructions, THE_CHAT, toldTo } from "./instructions";
import { type LeftNotice, leavingNotices } from "./left-notices";
import { openLink } from "./link";
import { McpServers } from "./mcp";
import { openMemory } from "./memory";
import { OneProgram } from "./one-program";
import { personsFolders, readSettings } from "./persons-settings";
import { QuietSummary } from "./quiet-summary";
import { Secrets } from "./secrets";
import { type AnswerBeside, SideQuestions } from "./side-questions";
import { type ModelWindow, summedUpAt } from "./summed-up";
import type { HarnessTraits } from "./traits";
import { Turns, type TurnsOptions } from "./turns";

/** What a harness brings to its chats. */
export interface HarnessedChat
  extends Pick<TurnsOptions, "answer" | "state" | "works" | "replay" | "wentBack"> {
  /** What it answers beside its turns: its models, and what more it has. */
  readonly methods: ChatMethods;
  /** Those of them that may take long, and what ends one: they are answered whatever else still is. */
  readonly outsideTheOrder?: readonly ChatHostMethod[];
  /**
   * Puts a notice of the app's into the chat, which begins no run; one under way reads it at its next step. Done once it
   * stands there.
   */
  readonly leave: (notice: LeftNotice) => Promise<void>;
  /** Asks the cheapest model of the chat's provider something beside the chat: its name. */
  readonly aside: AskAside;
  /**
   * Answers a side question from what the chat holds. Left out: the chat takes none, and another chat that goes on from it
   * gets no summary of it, only its last messages.
   */
  readonly beside?: AnswerBeside;
  /**
   * Sums the chat up though nobody asked for it (`quiet-summary.ts`), says so as such (`idle`), and puts its last messages
   * after the summary (`last-messages.ts`). Left out: its persistent agents are not summed up in a quiet hour.
   */
  readonly sumUpUnasked?: () => Promise<void>;
  /** The chat begins anew, with another file: what of it runs beside the turns is of the one before. */
  readonly beginsAnew?: () => void;
  /** Ends what of it runs beside the turns, as the chat ends. */
  readonly close?: () => Promise<void>;
}

/** The chat, as its harness has it. */
export interface OpenChat extends Pick<Turns, "hold" | "begin" | "alone" | "settle"> {
  readonly frame: ChatFrame;
  /** Its file; another's once the chat began anew. */
  readonly file: () => ChatFile;
  /** The app's own tools, which the harness gives its agent beside its own. */
  readonly tools: readonly AppTool[];
  /** What the app tells every chat, for the instructions the harness gives its model. */
  readonly notes: string;
  /** What the person wrote for their chats, as it was when this program started. */
  readonly instructions: Instructions;
  /**
   * The same for a helper of the chat's, by the name of its kind, that works in this folder, by its real path: read now
   * where that is another one than the chat's.
   */
  readonly instructionsFor: (helper: string, folder: string) => Instructions;
  /** The kinds of helpers they wrote, for a harness whose chats have helpers. */
  readonly kinds: readonly HelperKind[];
  /**
   * The person's saved secrets. The chat's events and its file have none of their values already; the harness takes them out
   * of each request to its model and of what its own methods answer, asks before each tool whether it may run (`refusal`),
   * and puts them into commands.
   */
  readonly secrets: Pick<Secrets, "hidden" | "filled" | "refusal">;
  /** The person's MCP servers, for a harness that says it takes them (`HarnessWays.mcpServers`). */
  readonly mcpServers: McpServers;
  /** The browser its agent works in, for a harness that says it takes one; `beside()` is one for a helper of the chat's. */
  readonly browser: Pick<Browser, "beside"> | undefined;
  /** With how much in it the person has a chat with this model summed up by itself (`summed-up.ts`). */
  readonly summedUpAt: (model: ModelWindow) => number | null;
}

/** What a harness says of itself, for what every chat's program does. */
export interface HarnessWays {
  /** What of the traits holds for it. A file is not among them: the turns name each by its path (`sent-files.ts`). */
  readonly traits?: Omit<HarnessTraits, "opensLocal">;
  readonly counting?: Counting;
  /** It gives its agent the tools of the person's MCP servers; else nobody asks for them. */
  readonly mcpServers?: true;
  /** Its agent has no browser of its own: it is given the app's tools for one (`browser/`). */
  readonly browser?: true;
}

/** What a chat's program is, as its server knows it (`Harness.program`). */
export type ProgramIdentity = Required<Pick<ChatHostHello, "harness" | "version">> &
  Pick<ChatHostHello, "features">;

export async function runProgram(
  who: ProgramIdentity,
  harnessed: (chat: OpenChat) => HarnessedChat | Promise<HarnessedChat>,
  { traits = {}, counting, mcpServers: takesServers, browser: givesBrowser }: HarnessWays = {},
): Promise<never> {
  const opened = await openLink(process.argv.slice(2), () => process.exit(1));
  if (opened === null) return process.exit(1);
  const { link, rest } = opened;
  try {
    const [root, saved] = rest;
    if (root === undefined) throw new Error("The folder of the chats is missing.");
    const one = new OneProgram();
    if (saved !== undefined && !one.runs(saved))
      throw new Error("Another program of the app's runs this chat already.");
    const secrets = new Secrets();
    const frame = new ChatFrame(link, secrets.hidden);
    const failed = (error: Error): void =>
      frame.emit({
        type: "notice",
        level: "error",
        message: `The chat could not be saved: ${error.message}`,
      });
    const folders = personsFolders(process.env);
    const settings = readSettings(folders);
    const written = readInstructions(folders);
    const instructions = toldTo(THE_CHAT, written);
    const memory = openMemory(folders, process.env, {
      file: () => turns.file,
      hidden: secrets.hidden,
      warn: (message) => frame.emit({ type: "notice", level: "warning", message }),
      log: link.log,
      waiting: join(dirname(root), "memory-waiting"),
    });
    const notes = [await appNotes(process.env, traits), ...(memory === null ? [] : [memory.note])];
    const begin = (): ChatFile =>
      ChatFile.begin(root, process.cwd(), failed, counting, secrets.hidden);
    const file =
      saved === undefined ? begin() : ChatFile.open(saved, failed, counting, secrets.hidden);
    const mcpServers = new McpServers(frame.requests, frame.emit);
    const browser =
      givesBrowser && new Browser((signal) => frame.requests.ask("app.browser", null, signal));
    let harness: HarnessedChat | undefined;
    let sideQuestions: SideQuestions | undefined;
    let nameToKeep: NameToKeep | undefined;
    const ends = new AbortController();
    const turns = new Turns({
      frame,
      file,
      another: () => {
        // What is left of the chat that ends here.
        void memory?.end();
        void browser?.end();
        sideQuestions?.cancel();
        harness?.beginsAnew?.();
        return begin();
      },
      answer: async (run) => {
        // A new chat has its file from its first message on.
        one.runs(turns.file.path);
        return harness?.answer(run);
      },
      state: () => harness?.state() ?? {},
      works: () => harness?.works?.() === true,
      replay: () => harness?.replay?.(),
      wentBack: async () => harness?.wentBack?.(),
      secrets,
      ...(memory === null ? {} : { background: memory.forFirst }),
      answered: (messages) => {
        memory?.answered(messages);
        if (harness === undefined) return;
        const chat = {
          file: () => turns.file,
          hold: turns.hold,
          ask: harness.aside,
          name: (title: string) => turns.name(title, "auto"),
          log: link.log,
        };
        void nameAfterAnswer(chat, messages, ends.signal);
        void nameToKeep?.answered(messages, ends.signal);
      },
    });
    harness = await harnessed({
      frame,
      file: () => turns.file,
      hold: turns.hold,
      begin: turns.begin,
      alone: turns.alone,
      settle: turns.settle,
      tools: [
        ...appTools(frame, traits),
        ...(memory?.tools ?? []),
        ...(browser === undefined ? [] : browserTools(browser)),
      ],
      notes: notes.join("\n\n"),
      instructions,
      instructionsFor: (helper, folder) =>
        toldTo(
          helper,
          folder === folders.folder ? written : readInstructions({ ...folders, folder }),
        ),
      kinds: readKinds(folders),
      secrets,
      mcpServers,
      browser,
      summedUpAt: (model) => summedUpAt(settings, model),
    });
    const { outsideTheOrder = [], state, beside, sumUpUnasked, close } = harness;
    const askBeside =
      beside &&
      ((text: string, signal: AbortSignal): Promise<string> =>
        beside({ text, signal, before: [], onText: () => {} }));
    if (beside !== undefined)
      sideQuestions = new SideQuestions(
        { file: () => turns.file, frame, hidden: secrets.hidden },
        beside,
      );
    if (askBeside !== undefined)
      nameToKeep = new NameToKeep({
        file: () => turns.file,
        hold: turns.hold,
        ask: askBeside,
        keep: (title) => turns.name(title, "user"),
        log: link.log,
      });
    const quiet =
      sumUpUnasked &&
      new QuietSummary({
        idle: () => turns.idle,
        saidAt: () => {
          const last = turns.file.entries.findLast(({ type }) => type === "message");
          return last && Date.parse(last.timestamp);
        },
        holds: () => state().contextUsage?.tokens,
        sumUp: sumUpUnasked,
        log: link.log,
      });
    const forAnother = {
      sum_up_for_another: async () =>
        secrets.hidden(await sumUpForAnother(turns.file.entries, askBeside)),
    } satisfies ChatMethods;
    const methods = withCommands(
      {
        ...turns.methods,
        ...forAnother,
        ...leavingNotices(harness.leave, (text) => secrets.hidden(forModel(text, turns.file.path))),
        ...sideQuestions?.methods,
        ...quiet?.methods,
        ...harness.methods,
      },
      instructions.skills,
      (message) => frame.emit({ type: "notice", level: "error", message }),
    );
    frame.introduce(methods, () => ({
      ...who,
      session: { id: turns.file.id, file: turns.file.path, cwd: turns.file.folder },
    }));
    void secrets.follow(frame.requests, link.log);
    if (takesServers) void mcpServers.follow(link.log);
    const stopHandback = link.handBackWhenAlone(() => turns.idle);
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, link.stopInput);
    await frame.serve({
      // A page or a server that joins is shown what is live at once, whatever else is being answered. And a menu whose
      // providers do not answer keeps no Stop waiting.
      outsideTheOrder: new Set<ChatHostMethod>([
        "replay_live",
        "live_events",
        "get_model_menu",
        "btw_cancel",
        // Answered once the run that is under way has read it.
        "leave_notice",
        // The chat's model writes for minutes.
        "sum_up_for_another",
        ...outsideTheOrder,
      ]),
      close: async () => {
        ends.abort();
        quiet?.end();
        sideQuestions?.cancel();
        await Promise.all([turns.close(), close?.()]);
        await Promise.all([memory?.end(), browser?.end()]);
      },
    });
    stopHandback();
  } catch (error) {
    link.log(`Error: ${error instanceof Error ? error.message : String(error)}`);
    return process.exit(1);
  }
  return process.exit((await link.close()) ? 0 : 1);
}
