/**
 * A pi chat's helpers: who works, who waits for a place, and what the chat is still to be told of those that ended. Each
 * has a transcript beside the chat's file (`helper.ts`), from which it can be woken for as long as the chat is there.
 *
 * They work beside the chat, over its turns and their Stop, and end with its program. The last entry of a transcript says
 * whether the chat knows how it ended: where it does not, the program ended first, and the next one tells the chat.
 */
import { readdir, realpath, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { JobList, JobRow } from "@omp-app/contracts/chat-host";
import type { ChatFile } from "../../chat-program/chat-file";
import type { ChatMethods } from "../../chat-program/frame";
import { type HelperKind, isAmong } from "../../chat-program/helper-kinds";
import { type HelperEnd, HelperRoster, kindIn } from "../../chat-program/helpers";
import { type Instructions, SOME_HELPER } from "../../chat-program/instructions";
import { HELPER_DONE } from "../../modules/A1/sessions/parser";
import { readSubagentPage } from "../../modules/A1/sessions/subagent-read";
import { type Asks, type Counts, HELPER, Helper, type HelperOptions } from "./helper";
import { levelOf } from "./kinds";

/** How many work at once; the others wait. */
const AT_ONCE = 6;
/** Those that end within this time are told together. */
const TOGETHER_MS = 200;
/** The kind of a transcript's last entry once the chat was told of its end. */
const TOLD = "omp-app.helper-told";
/** So many bytes at a transcript's end hold that entry. */
const TAIL_BYTES = 1_024;
/** So long one that ended stands among the chat's jobs, as omp's. */
const JOB_KEPT_MS = 5 * 60_000;
const NAME_WORDS = 4;
const NAME_CHARS = 40;
const LINE_CHARS = 80;

const CUT_OFF =
  "The chat's program ended while it worked. subagent_tell wakes it, with all it knew.";
const STOPPED = "The user stopped it. subagent_tell wakes it, with all it knew.";

/** A helper to start, as the agent asks for it. */
export interface Task {
  readonly task: string;
  readonly name?: string;
  /** Its kind, by name. */
  readonly agent?: string;
  readonly model?: string;
  readonly cwd?: string;
}

/** One that ended, until the chat was told. */
interface Ended {
  readonly id: string;
  readonly status: HelperEnd;
  /** What the chat reads of it. */
  readonly report: string;
  readonly tookMs?: number;
  /** Its transcript, as long as that does not say that the chat was told. */
  file: ChatFile | undefined;
}

/** What the chat gives its helpers. */
export interface ForHelpers extends Pick<HelperOptions, "chat" | "open" | "ready"> {
  /** With what one asks: the chat's own model. Fails, in words, where that one cannot be asked. */
  readonly own: () => Promise<Asks>;
  /**
   * With what one asks that has the first of these models that there is, each maybe with a thinking level at its end;
   * `level`: for one without. undefined: there is none of them.
   */
  readonly asks: (
    models: readonly string[],
    level?: Asks["thinkingLevel"],
  ) => Promise<Asks | undefined>;
  /** The names of all models that can be asked. */
  readonly models: () => Promise<readonly string[]>;
  /** One ended, and the chat is to be told (`take`). */
  readonly ended: () => void;
}

export class HelperChats {
  readonly #of: ForHelpers;
  readonly #roster: HelperRoster;
  /** Those at work and those that wait for a place, as they were started. */
  readonly #helpers = new Map<string, Helper>();
  /** What each that ended had come to, for when it is woken. */
  readonly #counts = new Map<string, Counts>();
  /** Those the chat stops itself: it needs no word of their end. */
  readonly #stoppedByChat = new WeakSet<Helper>();
  #ended: Ended[] = [];
  /** Those that ended lately, as the Jobs panel has them, the latest first. */
  #jobs: JobRow[] = [];
  #together: ReturnType<typeof setTimeout> | undefined;
  /** How many were started so far. */
  #started = 0;

  constructor(of: ForHelpers) {
    this.#of = of;
    this.#roster = new HelperRoster(of.chat.frame.emit);
  }

  /** Whether one works, or has ended and the chat does not know it yet. */
  get busy(): boolean {
    return this.#helpers.size > 0 || this.untold;
  }

  /** Whether the chat is still to be told of one. */
  get untold(): boolean {
    return this.#ended.length > 0;
  }

  /** Its helpers as omp's subagents stand among a chat's jobs. */
  jobs(): JobList {
    const since = Date.now() - JOB_KEPT_MS;
    this.#jobs = this.#jobs.filter(({ endTime = 0 }) => endTime > since);
    return {
      running: [...this.#helpers.values()].map((helper) => jobOf(helper, "running")),
      recent: this.#jobs.filter(({ id }) => !this.#helpers.has(id)),
    };
  }

  /** Starts one for each task; where something is wrong with one of them, none. */
  async start(call: string, tasks: readonly Task[], context = "") {
    const chat = this.#of.chat.file();
    const ready = await Promise.all(
      tasks.map(async ({ task, name, agent = HELPER, model, cwd }) => {
        const kind = this.#kind(agent);
        return {
          task,
          name,
          kind,
          ...(await this.#asksFor(kind, model)),
          folder: await folderAt(chat.folder, cwd),
        };
      }),
    );
    const names = await this.#names();
    const taken = new Set([...names, ...this.#helpers.keys()].map((name) => name.toLowerCase()));
    const started = ready.map(({ task, name = "", kind, asks, without, folder }) => {
      const title = firstLine(task);
      const id = unused(nameFrom(name) || nameFrom(title) || "Subagent", taken);
      const file = chat.helper(id, folder);
      file.rename(title, "auto");
      // The task first: by its first line the user knows it.
      const text = [task.trim(), context.trim()].filter(Boolean).join("\n\n");
      const { opened } = this.#work(text, { id, file, asks, kind, call });
      const { name: agent, source: agentSource } = kind ?? { name: HELPER, source: "bundled" };
      return { id, title, agent, agentSource, without, opened };
    });
    await Promise.all(started.map(({ opened }) => opened));
    return started;
  }

  /** The kind by this name; undefined for a helper of none. Fails, in words, where there is no such kind. */
  #kind(name: string): HelperKind | undefined {
    const { kinds } = this.#of.chat;
    // One the person calls as the app calls a helper of none: it is what every such helper is then.
    const kind = kinds.find((each) => each.name === name);
    if (kind !== undefined || name === HELPER) return kind;
    const there = kinds.map((each) => each.name).join(", ");
    throw new Error(
      `There is no kind of subagents "${name}". ${there === "" ? "There is none." : `There are: ${there}.`}`,
    );
  }

  /**
   * With what a helper asks: the model the chat names, else the first of its kind's that there is, else the chat's own.
   * `without`: its kind's, where it goes without any of them.
   */
  async #asksFor(
    kind: HelperKind | undefined,
    named?: string,
  ): Promise<{ readonly asks: Asks; readonly without?: readonly string[] }> {
    const { own, asks, models } = this.#of;
    const wanted = named === undefined ? (kind?.models ?? []) : [named];
    const level = levelOf(kind?.thinkingLevel);
    const found = await asks(wanted, level);
    if (found !== undefined) return { asks: found };
    if (named !== undefined) {
      const there = (await models()).join(", ");
      throw new Error(`There is no model "${named}". There are: ${there}.`);
    }
    const its = await own();
    return {
      asks: level === undefined ? its : { ...its, thinkingLevel: level },
      ...(wanted.length === 0 ? {} : { without: wanted }),
    };
  }

  /** Says something to one. True: it works, and reads it at its next step; false: it had ended, and goes on with it. */
  async tell(id: string, message: string): Promise<boolean> {
    if (!this.#helpers.has(id)) {
      await this.known(id);
      // Its transcript is opened anew: whatever is still to be written there comes first.
      for (const ended of this.#ended) if (ended.id === id) markTold(ended);
      const file = this.#of.chat.file().helper(id);
      const { model, thinkingLevel } = file.setTo;
      const kind = this.#kind(kindIn(file.entries) ?? HELPER);
      // Its own model may be gone since, or signed out.
      const now =
        (await this.#of.asks(model === undefined ? [] : [model])) ??
        (await this.#asksFor(kind)).asks;
      const level = thinkingLevel === null ? "off" : thinkingLevel;
      const asks: Asks =
        level === undefined ? now : { ...now, thinkingLevel: level as Asks["thinkingLevel"] };
      // Nobody else has woken it meanwhile.
      if (!this.#helpers.has(id)) {
        await this.#work(message, { id, file, asks, kind }).opened;
        return false;
      }
    }
    await this.#helpers.get(id)?.tell(message);
    return true;
  }

  /** Stops one; false for one that does not work. */
  async stop(id: string, byChat = false): Promise<boolean> {
    const helper = this.#helpers.get(id);
    if (helper === undefined) return false;
    if (byChat) this.#stoppedByChat.add(helper);
    await helper.stop();
    return true;
  }

  /** Fails, in words, where none of this name ever helped in this chat. */
  async known(id: string): Promise<void> {
    const names = await this.#names();
    if (names.includes(id)) return;
    const there = names.length === 0 ? "There is none." : `There are: ${names.join(", ")}.`;
    throw new Error(`No subagent is called "${id}". ${there}`);
  }

  /** What the chat has now been told of those that ended since the last time, in the form of omp's jobs that ended. */
  take() {
    clearTimeout(this.#together);
    this.#together = undefined;
    const ended = this.#ended;
    this.#ended = [];
    ended.forEach(markTold);
    // As omp says it of a subagent that was stopped: by this word the app tells it from one that failed.
    const jobs = ended.map(({ status, ...rest }) => ({
      ...rest,
      status: status === "aborted" ? ("cancelled" as const) : status,
    }));
    return {
      customType: "async-result",
      content: jobs
        .map(
          ({ id, status, report }) =>
            `<task-result id="${id}" status="${status}">\n${report}\n</task-result>`,
        )
        .join("\n\n"),
      details: {
        jobs: jobs.map(({ id, status, tookMs }) => ({
          type: "task",
          jobId: id,
          status,
          ...(tookMs === undefined ? {} : { durationMs: tookMs }),
        })),
      },
      display: true,
    };
  }

  /** Finds those whose end the chat's last program did not tell it: they were at work as it ended, or just done. */
  async findUntold(): Promise<void> {
    const chat = this.#of.chat.file();
    for (const id of await this.#names()) {
      const transcript = Bun.file(join(chat.helpers, `${id}.jsonl`));
      const tail = await transcript.slice(Math.max(0, transcript.size - TAIL_BYTES)).text();
      if (tail.trimEnd().split("\n").at(-1)?.includes(`"customType":"${TOLD}"`)) continue;
      const file = chat.helper(id);
      const last = file.entries.at(-1);
      const done = last?.type === "custom" && last.customType === HELPER_DONE;
      this.#ended.push({
        id,
        status: done ? "completed" : "aborted",
        report: reportOf(done ? undefined : CUT_OFF, file),
        file,
      });
    }
  }

  /** Ends them all: the chat's program ends, or another chat begins in it. */
  async leave(): Promise<void> {
    clearTimeout(this.#together);
    this.#together = undefined;
    this.#ended = [];
    this.#jobs = [];
    this.#counts.clear();
    this.#roster.clear();
    await Promise.all([...this.#helpers.values()].map((helper) => helper.leave()));
  }

  readonly replay = (): void => this.#roster.replayHelpers();

  readonly methods = {
    get_subagents: async () => ({ subagents: this.#of.chat.secrets.hidden(this.#roster.list()) }),
    set_subagent_subscription: async ({ level }) => {
      this.#roster.setLevel(level);
      return { level: this.#roster.level };
    },
    get_subagent_messages: async ({ subagentId, sessionFile = "", fromByte = 0 }) => {
      const id = subagentId ?? basename(sessionFile, ".jsonl");
      await this.known(id);
      const path = join(this.#of.chat.file().helpers, `${id}.jsonl`);
      if (subagentId === undefined && sessionFile !== path)
        throw new Error("That is no transcript of this chat's subagents.");
      const page = await readSubagentPage(path, fromByte);
      const messages = page.entries.flatMap(({ type, message }) =>
        type === "message" ? [message] : [],
      );
      return this.#of.chat.secrets.hidden({ ...page, messages });
    },
    cancel_subagent: async ({ subagentId }) => ({ cancelled: await this.stop(subagentId) }),
    steer_subagent: async ({ subagentId, message }) => {
      const helper = this.#helpers.get(subagentId);
      if (helper === undefined) throw new Error(`${subagentId} does not work any more.`);
      await helper.tell(message);
      return {};
    },
    wake_subagent: async ({ subagentId, message }) => {
      await this.tell(subagentId, message);
      return {};
    },
  } satisfies ChatMethods;

  /** Has one work, now or once it has a place, and hears how it ends. */
  #work(text: string, one: Pick<HelperOptions, "id" | "file" | "asks" | "kind" | "call">): Helper {
    const { chat, open, ready } = this.#of;
    this.#started += 1;
    const helper = new Helper({
      ...one,
      instructions: ofItsKind(
        one.kind,
        chat.instructionsFor(one.kind?.name ?? SOME_HELPER, one.file.folder),
      ),
      index: this.#started,
      before: this.#counts.get(one.id),
      roster: this.#roster,
      chat,
      open,
      ready,
    });
    this.#helpers.set(helper.id, helper);
    this.#givePlaces();
    helper.work(text).then(
      (status) => {
        if (!helper.left) {
          this.#counts.set(helper.id, helper.counts);
          this.#hear(helper, status);
        }
        this.#gone(helper);
      },
      // pi made no session for it: who started it hears that (`opened`).
      () => this.#gone(helper),
    );
    return helper;
  }

  #hear(helper: Helper, status: HelperEnd): void {
    const { id, file, tookMs, error } = helper;
    const job = jobOf(helper, status === "aborted" ? "cancelled" : status);
    this.#jobs = [{ ...job, endTime: Date.now() }, ...this.#jobs.filter((each) => each.id !== id)];
    const why = { completed: undefined, failed: `It failed: ${error}`, aborted: STOPPED }[status];
    const ended: Ended = { id, status, report: reportOf(why, file), tookMs, file };
    if (this.#stoppedByChat.has(helper)) markTold(ended);
    else {
      this.#ended.push(ended);
      this.#together ??= setTimeout(this.#of.ended, TOGETHER_MS);
    }
  }

  #gone({ id }: Helper): void {
    this.#helpers.delete(id);
    this.#givePlaces();
    this.#of.chat.settle();
  }

  #givePlaces(): void {
    for (const helper of [...this.#helpers.values()].slice(0, AT_ONCE)) helper.begin();
  }

  /** The names of all that ever helped in this chat. */
  async #names(): Promise<string[]> {
    const names = await readdir(this.#of.chat.file().helpers).catch(() => []);
    return names.filter((name) => name.endsWith(".jsonl")).map((name) => basename(name, ".jsonl"));
  }
}

/** What a helper of the kind is told: of the skills those its kind names. */
function ofItsKind(kind: HelperKind | undefined, all: Instructions): Instructions {
  return { ...all, skills: all.skills.filter(({ name }) => isAmong(name, kind?.skills)) };
}

const jobOf = ({ id, began }: Helper, status: JobRow["status"]): JobRow => ({
  id,
  type: "task",
  status,
  label: id,
  startTime: began,
  agentId: id,
  own: true,
});

function markTold(ended: Ended): void {
  ended.file?.append({ type: "custom", customType: TOLD });
  ended.file = undefined;
}

/** What the chat reads of one that ended: why it did, where it was not done, and the last it said. */
function reportOf(why: string | undefined, { messages }: ChatFile): string {
  let said = "";
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    said = message.content.map((part) => (part.type === "text" ? part.text : "")).join("") || said;
  }
  return [why, said].filter(Boolean).join("\n\n");
}

/** What a helper's task is called: its first line. */
function firstLine(task: string): string {
  const line = task.trim().split("\n", 1)[0] ?? "";
  return line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS - 1)}…` : line;
}

/** A helper's name from these words: `LookAroundTheGarden`; empty where none of them has a letter for it. */
const nameFrom = (words: string): string =>
  words
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .slice(0, NAME_WORDS)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("")
    .slice(0, NAME_CHARS);

/** The name, with a number where another has it already. In small letters, as some disks do not tell those apart. */
function unused(name: string, taken: Set<string>): string {
  let free = name;
  for (let nth = 2; taken.has(free.toLowerCase()); nth++) free = `${name}${nth}`;
  taken.add(free.toLowerCase());
  return free;
}

/** The folder a helper works in, from the chat's, by its real path: what is written for it is looked for above that. */
async function folderAt(chat: string, cwd = "."): Promise<string> {
  const folder = resolve(chat, cwd);
  const found = await stat(folder).catch(() => undefined);
  if (found?.isDirectory() !== true) throw new Error(`There is no folder ${folder}.`);
  return realpath(folder);
}
