/**
 * What chats ask for on the computers, and what they were given: one request for a whole job (`omp-app access ask`), kept
 * until the computer answers it, it is withdrawn, a day passed, or the chat is gone. The server only carries it: the
 * computer's guard shows it in its own words and asks the password, and its state (the jobs it says run) is the answer.
 * Each chat is told by itself when it is allowed, denied and over, also when the computer could not be reached meanwhile,
 * so the jobs seen running are kept here as well (`<app data>/device-access/asks.json`).
 */

import { randomUUID } from "node:crypto";
import { join, posix } from "node:path";
import {
  AccessAsk,
  AccessAskFolder,
  type AccessCommand,
  type AccessCommandAnswer,
  AccessJob,
  AccessMachineId,
  type AccessPhone,
  type AccessWork,
  type PhoneFolder,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { z } from "zod";
import type { Logger } from "../../logging";
import { readKeptList, writeKept } from "../../modules/A1/fs/kept-file";
import type { SavedMachine } from "./store";
import { oneLine } from "./words";

/** How long a request waits for the person. */
const ASK_LASTS_MS = 24 * 3_600_000;
/** A job whose time passed on a computer that says nothing is over after this long. */
const SILENT_MS = 60_000;
/** Time asked for and given differ by what the person took to answer: this much counts as the same. */
const SAME_MS = 60_000;

/** A question for the person in a Workbench thread, which the app asks and settles by itself. */
export interface AccessQuestions {
  /** Posts it; throws when the chat has no such thread. Returns the entry's id. */
  ask(question: {
    readonly thread: string;
    readonly chat: string;
    readonly text: string;
    readonly context: string;
  }): Promise<string>;
  /** Settles it, unless the person answered it in the thread. */
  settle(
    at: { readonly thread: string; readonly ask: string },
    how:
      | { readonly answer: string }
      | { readonly skipped: string }
      | { readonly withdrawn: string },
  ): Promise<void>;
}

const KeptAsk = z.object(AccessAsk.omit({ alias: true }).shape);
type KeptAsk = z.infer<typeof KeptAsk>;

const KeptJob = z.object({
  machineId: AccessMachineId,
  chat: z.string(),
  job: AccessJob,
  /** The chat ended it itself (or is gone): nothing is told, and it is ended as soon as the computer can be reached. */
  ending: z.boolean(),
});
type KeptJob = z.infer<typeof KeptJob>;

/** A computer's state as its link last told it. */
export interface HeardAccess {
  readonly on: boolean;
  /** ISO time access ends; null while off. */
  readonly until: string | null;
  /** The chats allowed until they are removed; null from a computer that keeps none (every chat may). */
  readonly grants: readonly string[] | null;
  /** The jobs that run; null from a computer whose version knows none. */
  readonly jobs: readonly AccessJob[] | null;
  /** The phones it takes allowances from; null from a computer whose version takes none. */
  readonly phones: readonly AccessPhone[] | null;
  /** The folders shared with agents there until they are removed. */
  readonly shared: readonly PhoneFolder[];
}

export interface AccessAsksDeps {
  /** The folder of agent access's data. */
  readonly folder: string;
  readonly machines: () => readonly SavedMachine[];
  readonly threadOfScope: (scopeId: string) => string | null;
  readonly chatName: (threadId: string) => Promise<string | null>;
  /** Ends a chat's job on a computer; false without a link to it. */
  readonly endJob: (machineId: string, threadId: string) => boolean;
  /** Tells a chat the person's answer: it goes on with it at once. */
  readonly notify: (threadId: string, text: string) => void;
  /** Tells a chat what is over: a chat that rests hears it with its next turn, as it is no reason to begin one. */
  readonly news: (threadId: string, text: string) => void;
  readonly changed: (work: AccessWork) => void;
  /** A chat asked for a computer: its person may be anywhere. */
  readonly asked?: (ask: {
    readonly threadId: string;
    readonly chat: string;
    readonly alias: string;
    /** Whether the request still waits for the person. */
    readonly waits: () => boolean;
  }) => void;
  readonly questions?: AccessQuestions;
  readonly now?: () => number;
  readonly logger?: Logger;
}

/** What `omp-app access` was asked for and cannot do: the reason is its answer. */
export class AccessRefused extends Error {}

const keyOf = (machineId: string, threadId: string): string => `${machineId} ${threadId}`;

const covers = (outer: string, inner: string): boolean =>
  inner === outer || inner.startsWith(`${outer}/`);

/** A time as a chat reads it: this server's clock, and how long that is from now. */
function timeWords(iso: string, now: number): string {
  const clock = new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const minutes = Math.max(0, Math.round((Date.parse(iso) - now) / 60_000));
  return `${clock} (${minutes} ${minutes === 1 ? "minute" : "minutes"} from now)`;
}

const use = (write: boolean): string => (write ? "read and change" : "read only");

/** `30m`, `2h`, as `omp-app access ask` takes it. */
const lengthFlag = (minutes: number): string =>
  minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;

/** What is asked for, as short points. */
const wishes = ({
  minutes,
  folders,
  sudoMinutes,
}: Pick<AccessAsk, "minutes" | "folders" | "sudoMinutes">): string[] => [
  `access for ${lengthFlag(minutes)}`,
  ...folders.map(({ path, write }) => `${oneLine(path)} (${use(write)})`),
  ...(sudoMinutes === null ? [] : [`sudo for ${lengthFlag(sudoMinutes)}`]),
];

/** The home of the computer's owner, from a job's folder and where it is reached (both end with its place there). */
function homeOf(job: AccessJob): string | null {
  for (const { path, at } of job.folders) {
    const [real, mounted] = [path.split("/"), at.split("/")];
    let same = 0;
    while (same < real.length && real.at(-1 - same) === mounted.at(-1 - same)) same += 1;
    if (same > 0) return real.slice(0, real.length - same).join("/");
  }
  return null;
}

/** The job's folder that lets the chat use what it asks for, or undefined. */
function folderFor(
  job: AccessJob,
  asked: AccessAskFolder,
): AccessJob["folders"][number] | undefined {
  const home = homeOf(job);
  const path = asked.path.startsWith("~/")
    ? home === null
      ? null
      : `${home}${asked.path.slice(1)}`
    : asked.path;
  return path === null
    ? undefined
    : job.folders.find((each) => covers(each.path, path) && (each.write || !asked.write));
}

/** Where a job's folders are reached, and its sudo: a line each. */
const places = (job: AccessJob, now: number): string[] => [
  ...job.folders.map(
    ({ path, at, write }) => `- ${oneLine(path)} (${use(write)}) is at ${oneLine(at)}`,
  ),
  ...(job.sudoUntil === null ? [] : [`- \`sudo -n\` works until ${timeWords(job.sudoUntil, now)}`]),
];

/** What of a request a job does not give, as short points. */
function missing(ask: Pick<AccessAsk, "folders" | "sudoMinutes">, job: AccessJob): string[] {
  return [
    ...ask.folders
      .filter((each) => folderFor(job, each) === undefined)
      .map(({ path, write }) => `${oneLine(path)} (${use(write)})`),
    ...(ask.sudoMinutes !== null && job.sudoUntil === null ? ["sudo"] : []),
  ];
}

/** Whether the person gave more: another end, a folder, a folder to change, sudo. What only ended is not that. */
function grew(before: AccessJob | undefined, job: AccessJob): boolean {
  return (
    before === undefined ||
    Date.parse(job.until) > Date.parse(before.until) ||
    (job.sudoUntil !== null &&
      (before.sudoUntil === null || Date.parse(job.sudoUntil) > Date.parse(before.sudoUntil))) ||
    job.folders.some(
      (each) =>
        !before.folders.some((was) => covers(was.path, each.path) && (was.write || !each.write)),
    )
  );
}

/** A folder as the computer will read it. Throws `AccessRefused` for one that leads elsewhere than it says. */
function asFolder({ path, write }: AccessAskFolder): AccessAskFolder {
  if (path.split("/").includes(".."))
    throw new AccessRefused(`a folder cannot have ".." in it: ${oneLine(path)}.`);
  const clean = { path: posix.normalize(path).replace(/\/$/, ""), write };
  if (AccessAskFolder.safeParse(clean).success) return clean;
  throw new AccessRefused(
    `${oneLine(path)} is no folder that can be allowed: name one inside the owner's home ('~/<folder>'), or a full path.`,
  );
}

/** The command that asks for a whole job, as a refused chat is told it. */
export const askCommand = (alias: string): string =>
  `omp-app access ask ${alias} --for 1h --why '<one line>' (and, each only when it is needed, --folder '~/<folder>', with --write after it to change files there, and --sudo 30m)`;

export class AccessAsks {
  readonly #deps: AccessAsksDeps;
  readonly #file: string;
  readonly #asks = new Map<string, KeptAsk>();
  readonly #jobs = new Map<string, KeptJob>();
  /** What each linked computer last said; absent without a link. */
  readonly #heard = new Map<string, HeardAccess>();
  #writing: Promise<unknown> = Promise.resolve();
  /** What was written and told last: the same again is neither. */
  #written = "";
  #told = "";
  #timer: ReturnType<typeof setTimeout> | null = null;
  #started = false;

  private constructor(deps: AccessAsksDeps) {
    this.#deps = deps;
    this.#file = join(deps.folder, "asks.json");
  }

  static async open(deps: AccessAsksDeps): Promise<AccessAsks> {
    const asks = new AccessAsks(deps);
    for (const each of (
      await readKeptList(asks.#file, "asks", (entry) => KeptAsk.safeParse(entry).data)
    ).entries)
      asks.#asks.set(keyOf(each.machineId, each.threadId), each);
    for (const each of (
      await readKeptList(asks.#file, "jobs", (entry) => KeptJob.safeParse(entry).data)
    ).entries)
      asks.#jobs.set(keyOf(each.machineId, each.job.threadId), each);
    return asks;
  }

  /** The chats can be told from now on: what ran out while the server was down is told. */
  start(): void {
    this.#started = true;
    this.#runOut();
  }

  stop(): void {
    this.#started = false;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** What is written so far. */
  async settled(): Promise<void> {
    await this.#writing;
  }

  /** The open requests, and the jobs on the computers that are linked now. */
  work(): AccessWork {
    return {
      asks: [...this.#asks.values()].flatMap((ask) => {
        const machine = this.#deps.machines().find(({ id }) => id === ask.machineId);
        return machine === undefined ? [] : [{ ...ask, alias: machine.alias }];
      }),
      jobs: [...this.#jobs.values()].flatMap(({ machineId, chat, job }) =>
        this.#heard.has(machineId) ? [{ ...job, machineId, chat }] : [],
      ),
      phones: [...this.#heard].flatMap(([machineId, { phones, shared }]) =>
        phones === null
          ? []
          : [
              {
                machineId: machineId as AccessMachineId,
                phones: [...phones],
                shared: [...shared],
              },
            ],
      ),
    };
  }

  /** An open request; undefined once it was answered or withdrawn. */
  open(id: string): KeptAsk | undefined {
    return [...this.#asks.values()].find((each) => each.id === id);
  }

  /** Whether this chat's request for the computer waits for the person. */
  waits(machineId: string, threadId: string): boolean {
    return this.#asks.has(keyOf(machineId, threadId));
  }

  /**
   * Whether a computer that lets this chat in until it is removed has answered its request with that: all it asked for
   * is to run commands, or the computer's version knows no jobs (`#allowedStepwise`).
   */
  answeredByGrant(machineId: string, threadId: string, knowsJobs: boolean): boolean {
    const ask = this.#asks.get(keyOf(machineId, threadId));
    return (
      ask !== undefined && (!knowsJobs || (ask.folders.length === 0 && ask.sudoMinutes === null))
    );
  }

  /** What `omp-app access` asks for its chat. Throws `AccessRefused` with the reason. */
  async command(asked: AccessCommand): Promise<AccessCommandAnswer> {
    const threadId = asked.scope === null ? null : this.#deps.threadOfScope(asked.scope);
    if (threadId === null)
      throw new AccessRefused(`run it in a chat of ${brand.name}: access is given to a chat.`);
    switch (asked.action) {
      case "ask":
        return this.#ask(threadId, asked);
      case "withdraw": {
        const machine = this.#named(asked.computer);
        const ask = this.#asks.get(keyOf(machine.id, threadId));
        if (ask === undefined) return done(`This chat has no open request for ${machine.alias}.`);
        await this.#close(ask, { withdrawn: "the chat does not need it any more." });
        return done(`Your request for ${machine.alias} is withdrawn.`);
      }
      case "done":
        return this.#done(threadId, asked.computer);
      case "status": {
        const machines =
          asked.computer === undefined ? this.#deps.machines() : [this.#named(asked.computer)];
        if (machines.length === 0) return done("No computer is linked to this app.");
        return done(machines.map((machine) => this.#statusOf(machine, threadId)).join("\n"));
      }
    }
  }

  #named(alias: string): SavedMachine {
    const machines = this.#deps.machines();
    const machine = machines.find((each) => each.alias === alias);
    if (machine !== undefined) return machine;
    throw new AccessRefused(
      machines.length === 0
        ? "no computer is linked to this app."
        : `no linked computer has the name ${oneLine(alias)}. Linked: ${machines.map((each) => each.alias).join(", ")}.`,
    );
  }

  async #ask(
    threadId: string,
    asked: Extract<AccessCommand, { action: "ask" }>,
  ): Promise<AccessCommandAnswer> {
    const machine = this.#named(asked.computer);
    const wish = {
      minutes: asked.minutes,
      folders: asked.folders.map(asFolder),
      sudoMinutes: asked.sudoMinutes,
      why: oneLine(asked.why),
    };
    const given = this.#given(machine, threadId, wish);
    if (given !== null) return done(given);
    const chat = ((await this.#deps.chatName(threadId)) ?? "").trim().slice(0, 120) || "A chat";
    const ask: KeptAsk = {
      id: randomUUID(),
      machineId: machine.id,
      threadId,
      chat,
      ...wish,
      askedAt: new Date(this.#now()).toISOString(),
      question: null,
    };
    if (asked.thread !== undefined) {
      if (this.#deps.questions === undefined)
        throw new AccessRefused("this app has no Workbench threads.");
      const question = await this.#deps.questions.ask({
        thread: asked.thread,
        chat: threadId,
        text: `Allow this chat to use ${machine.alias}?`,
        context: [
          `Why: ${wish.why}`,
          "",
          ...wishes(wish).map((each) => `- ${each}`),
          "",
          `Open the app on ${machine.alias} and select "Review" in its notification, or open its Agent access panel.${
            (this.#heard.get(machine.id)?.phones ?? []).length === 0
              ? ""
              : " You can also allow it on an iPhone or iPad that was added there."
          }`,
        ].join("\n"),
      });
      ask.question = { thread: asked.thread, ask: question };
    }
    // Looked up after the waits above: the one before it may have been answered meanwhile.
    const before = this.#asks.get(keyOf(machine.id, threadId));
    if (before !== undefined)
      await this.#close(before, { withdrawn: "a newer request takes its place." });
    this.#asks.set(keyOf(machine.id, threadId), ask);
    this.#save();
    const waits = (): boolean => this.open(ask.id) !== undefined;
    this.#deps.asked?.({ threadId, chat, alias: machine.alias, waits });
    this.#deps.logger?.info("device_access.asked", { machine: machine.alias });
    return {
      said: [
        `The owner of ${machine.alias} was asked: ${wishes(wish).join(", ")}.${before === undefined ? "" : " This takes the place of your request before."}`,
        "Their answer comes into this chat as a notice (agent-access). Do not ask again or wait for it: go on with what does not need it, or end your turn.",
      ].join("\n"),
      exit: 3,
    };
  }

  /** What to say when the chat has all of `wish` already; null when the person has to be asked. */
  #given(
    machine: SavedMachine,
    threadId: string,
    wish: Pick<AccessAsk, "minutes" | "folders" | "sudoMinutes">,
  ): string | null {
    const heard = this.#heard.get(machine.id);
    if (heard === undefined || !heard.on || heard.until === null) return null;
    const now = this.#now();
    const lasts = (until: string | null, minutes: number): boolean =>
      until !== null && Date.parse(until) >= now + minutes * 60_000 - SAME_MS;
    const job = heard.jobs?.find((each) => each.threadId === threadId);
    if (
      job !== undefined &&
      lasts(job.until, wish.minutes) &&
      (wish.sudoMinutes === null || lasts(job.sudoUntil, wish.sudoMinutes)) &&
      missing(wish, job).length === 0
    )
      return [
        `All of it is allowed already, on ${machine.alias} until ${timeWords(job.until, now)}.`,
        ...places(job, now),
      ].join("\n");
    if (!(heard.grants?.includes(threadId) ?? true) || !lasts(heard.until, wish.minutes))
      return null;
    if (wish.folders.length === 0 && wish.sudoMinutes === null)
      return `This chat may run commands on ${machine.alias} already, until ${timeWords(heard.until, now)}.`;
    return heard.jobs === null ? this.#stepByStep(machine, heard.until, wish) : null;
  }

  /** What a chat does on a computer whose version knows no jobs: it has access, and asks there for the rest. */
  #stepByStep(
    machine: SavedMachine,
    until: string,
    { folders, sudoMinutes }: Pick<AccessAsk, "folders" | "sudoMinutes">,
  ): string {
    return [
      `This chat may run commands on ${machine.alias} until ${timeWords(until, this.#now())}.`,
      ...(folders.length === 0
        ? []
        : [
            `Its ${brand.name} is an earlier version, so ask for each folder from there: ${folders
              .map(
                ({ path, write }) =>
                  `\`omp-app-device ask-folder '${oneLine(path).replaceAll("'", `'\\''`)}'${write ? " --write" : ""} --why '<one line>'\``,
              )
              .join(", ")}.`,
          ]),
      ...(sudoMinutes === null
        ? []
        : ["`sudo -n` works there once its owner allows sudo, which they do in the app."]),
    ].join("\n");
  }

  #done(threadId: string, alias: string | undefined): AccessCommandAnswer {
    const machine = alias === undefined ? null : this.#named(alias);
    const mine = [...this.#jobs.values()].filter(
      (each) =>
        each.job.threadId === threadId && (machine === null || each.machineId === machine.id),
    );
    if (mine.length === 0)
      return done(
        `This chat has no job${machine === null ? "" : ` on ${machine.alias}`} that could end.`,
      );
    const said = mine.map((each) => {
      const name = this.#aliasOf(each.machineId);
      return this.#end(each)
        ? `This chat's job on ${name} ends now: its access, folders and sudo there are gone.`
        : `${name} is not connected. This chat's job there ends as soon as it is, and by its time at the latest.`;
    });
    this.#save();
    return done(said.join("\n"));
  }

  /** Ends a job for its chat, which is not told of it. Whether the computer heard it. */
  #end(each: KeptJob): boolean {
    each.ending = true;
    return this.#deps.endJob(each.machineId, each.job.threadId);
  }

  #statusOf(machine: SavedMachine, threadId: string): string {
    const now = this.#now();
    const heard = this.#heard.get(machine.id);
    const ask = this.#asks.get(keyOf(machine.id, threadId));
    const job = heard?.jobs?.find((each) => each.threadId === threadId);
    const lasting = heard?.grants?.includes(threadId) === true;
    const has =
      job !== undefined
        ? [`allowed until ${timeWords(job.until, now)}`, ...places(job, now)].join("\n")
        : heard?.on === true && heard.until !== null && (lasting || heard.grants === null)
          ? `allowed until ${timeWords(heard.until, now)}`
          : ask === undefined
            ? `no access now. Ask for it with ${askCommand(machine.alias)}`
            : "no access now";
    return [
      `${machine.alias}: ${has}`,
      ...(ask === undefined ? [] : [`- asked and not answered yet: ${wishes(ask).join(", ")}`]),
    ].join("\n");
  }

  /** The person turned a request down. An id that is gone changes nothing. */
  async deny(id: string): Promise<void> {
    const ask = [...this.#asks.values()].find((each) => each.id === id);
    if (ask === undefined) return;
    const alias = this.#aliasOf(ask.machineId);
    await this.#close(ask, { skipped: `Denied for ${alias}.` });
    this.#deps.notify(
      ask.threadId,
      `${alias}'s owner denied your request (${wishes(ask).join(", ")}). Do not ask again unless they say so.`,
    );
  }

  /** The computer turned the chat down on its own (an earlier version asks there): the link tells the chat. */
  async denied(machineId: string, threadId: string): Promise<void> {
    const ask = this.#asks.get(keyOf(machineId, threadId));
    if (ask !== undefined)
      await this.#close(ask, { skipped: `Denied on ${this.#aliasOf(machineId)}.` });
  }

  /** The chat was deleted: its requests and its jobs end with it. */
  async chatGone(threadId: string): Promise<void> {
    for (const ask of [...this.#asks.values()])
      if (ask.threadId === threadId) await this.#close(ask, { withdrawn: "the chat was deleted." });
    for (const each of this.#jobs.values()) if (each.job.threadId === threadId) this.#end(each);
    this.#save();
  }

  /** The computer was removed from the app. */
  async machineGone(machineId: string, alias: string): Promise<void> {
    this.#heard.delete(machineId);
    for (const [key, each] of [...this.#jobs])
      if (each.machineId === machineId) this.#jobs.delete(key);
    for (const ask of [...this.#asks.values()]) {
      if (ask.machineId !== machineId) continue;
      await this.#close(ask, { skipped: `${alias} was removed from the app.` });
      this.#deps.news(
        ask.threadId,
        `${alias} was removed from the app, so nobody can allow your request for it.`,
      );
    }
    this.#save();
  }

  /** The computer's link ended: what runs there is not known until it is back, or until the time is over. */
  unlinked(machineId: string): void {
    if (this.#heard.delete(machineId)) this.#save();
  }

  /** The computer said its state: who was given what, and whose job is over. */
  heard(machineId: string, state: HeardAccess): void {
    this.#heard.set(machineId, state);
    if (state.jobs === null) {
      if (state.on && state.until !== null) this.#allowedStepwise(machineId, state);
      return;
    }
    for (const job of state.jobs) this.#runs(machineId, job);
    if (state.on && state.until !== null)
      this.#allowedLasting(machineId, state.until, state.grants);
    for (const each of [...this.#jobs.values()])
      if (
        each.machineId === machineId &&
        !state.jobs.some((job) => job.threadId === each.job.threadId)
      )
        this.#over(each, state.on ? "its owner ended it" : "agent access was turned off there");
    this.#save();
  }

  /** A job runs: new, changed, or as before. */
  #runs(machineId: string, job: AccessJob): void {
    const key = keyOf(machineId, job.threadId);
    const before = this.#jobs.get(key);
    const ask = this.#asks.get(key);
    const more = grew(before?.job, job);
    // A chat that was done while the computer could not be reached: it ends now, unless it was allowed anew.
    const ending = before?.ending === true && !more;
    const now: KeptJob = { machineId, chat: ask?.chat ?? before?.chat ?? "A chat", job, ending };
    this.#jobs.set(key, now);
    if (ending) {
      this.#deps.endJob(machineId, job.threadId);
      return;
    }
    if (!more) return;
    if (ask === undefined && before === undefined)
      void this.#deps
        .chatName(job.threadId)
        .then((name) => {
          if (name === null || this.#jobs.get(key) === undefined) return;
          this.#jobs.set(key, { ...(this.#jobs.get(key) ?? now), chat: name.slice(0, 120) });
          this.#save();
        })
        .catch(() => undefined);
    const alias = this.#aliasOf(machineId);
    const at = this.#now();
    const not = ask === undefined ? [] : missing(ask, job);
    this.#deps.notify(
      job.threadId,
      [
        `${alias}'s owner allowed this chat to use that computer until ${timeWords(job.until, at)}.`,
        ...places(job, at),
        ...(not.length === 0
          ? []
          : [`Not allowed: ${not.join(", ")}. Do not ask for it again unless they say so.`]),
        `Run \`omp-app access done ${alias}\` as soon as you need it no more.`,
      ].join("\n"),
    );
    if (ask !== undefined)
      void this.#close(ask, {
        answer: `Allowed on ${alias} until ${timeWords(job.until, at)}.${not.length === 0 ? "" : ` Not allowed: ${not.join(", ")}.`}`,
      });
  }

  /** The chats that are let in until they are removed: a request to run commands only is answered with that. */
  #allowedLasting(machineId: string, until: string, grants: readonly string[] | null): void {
    const alias = this.#aliasOf(machineId);
    for (const ask of [...this.#asks.values()]) {
      if (ask.machineId !== machineId || grants?.includes(ask.threadId) !== true) continue;
      if (!this.answeredByGrant(machineId, ask.threadId, true)) continue;
      this.#deps.notify(
        ask.threadId,
        `${alias}'s owner allowed this chat to run commands on that computer whenever agent access is on, now until ${timeWords(until, this.#now())}.`,
      );
      void this.#close(ask, { answer: `Allowed on ${alias}.` });
    }
  }

  /** A computer whose version knows no jobs is on: the requests of the chats it lets in are answered. */
  #allowedStepwise(machineId: string, state: HeardAccess): void {
    const machine = this.#deps.machines().find((each) => each.id === machineId);
    for (const ask of [...this.#asks.values()]) {
      if (ask.machineId !== machineId || machine === undefined || state.until === null) continue;
      if (state.grants !== null && !state.grants.includes(ask.threadId)) continue;
      this.#deps.notify(
        ask.threadId,
        `${machine.alias}'s owner allowed it. ${this.#stepByStep(machine, state.until, ask)}`,
      );
      void this.#close(ask, { answer: `Allowed on ${machine.alias}.` });
    }
  }

  /** A job is over: its chat is told, unless it ended it itself. */
  #over(each: KeptJob, why: string): void {
    this.#jobs.delete(keyOf(each.machineId, each.job.threadId));
    if (each.ending) return;
    const alias = this.#aliasOf(each.machineId);
    const reason = this.#now() >= Date.parse(each.job.until) - 2_000 ? "its time is over" : why;
    this.#deps.news(
      each.job.threadId,
      `This chat's access to ${alias} has ended: ${reason}. Its sessions, folders and sudo there ended with it. Ask again only when the work still needs it: ${askCommand(alias)}.`,
    );
  }

  /** Takes a request off the list, and settles its question. */
  async #close(ask: KeptAsk, how: Parameters<AccessQuestions["settle"]>[1]): Promise<void> {
    const key = keyOf(ask.machineId, ask.threadId);
    if (this.#asks.get(key) === ask) {
      this.#asks.delete(key);
      this.#save();
    }
    if (ask.question !== null)
      await this.#deps.questions?.settle(ask.question, how).catch((error: unknown) =>
        this.#deps.logger?.warn("device_access.question_failed", {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
  }

  /** Ends what ran out. */
  #runOut(): void {
    const now = this.#now();
    for (const ask of [...this.#asks.values()]) {
      if (Date.parse(ask.askedAt) + ASK_LASTS_MS > now) continue;
      const alias = this.#aliasOf(ask.machineId);
      void this.#close(ask, { skipped: "Nobody answered within 24 hours." });
      this.#deps.news(
        ask.threadId,
        `Nobody answered your request for ${alias} within 24 hours, so it has ended.`,
      );
    }
    for (const each of [...this.#jobs.values()])
      if (Date.parse(each.job.until) + SILENT_MS <= now) this.#over(each, "its time is over");
    this.#save();
  }

  /** Looks again when the next request or job runs out. */
  #arm(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.#started) return;
    const next = Math.min(
      ...[...this.#asks.values()].map((ask) => Date.parse(ask.askedAt) + ASK_LASTS_MS),
      ...[...this.#jobs.values()].map((each) => Date.parse(each.job.until) + SILENT_MS),
    );
    this.#timer =
      next === Number.POSITIVE_INFINITY
        ? null
        : setTimeout(
            () => this.#runOut(),
            Math.max(1_000, Math.min(next - this.#now(), ASK_LASTS_MS)),
          );
  }

  #aliasOf(machineId: string): string {
    return this.#deps.machines().find((each) => each.id === machineId)?.alias ?? "The computer";
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  /** Writes what is open and running, tells the pages, and sets the next end. */
  #save(): void {
    const kept = { version: 1, asks: [...this.#asks.values()], jobs: [...this.#jobs.values()] };
    const text = JSON.stringify(kept);
    if (text !== this.#written) {
      this.#written = text;
      this.#writing = this.#writing
        .then(() => writeKept(this.#file, JSON.parse(text)))
        .catch((error: unknown) =>
          this.#deps.logger?.warn("device_access.write_failed", {
            what: "asks",
            message: error instanceof Error ? error.message : String(error),
          }),
        );
    }
    const work = this.work();
    const told = JSON.stringify(work);
    if (told !== this.#told) {
      this.#told = told;
      this.#deps.changed(work);
    }
    this.#arm();
  }
}

const done = (said: string): AccessCommandAnswer => ({ said, exit: 0 });
