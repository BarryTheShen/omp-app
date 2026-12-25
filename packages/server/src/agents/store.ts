import { mkdir, readdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import {
  AGENT_NOTES_MAX,
  AGENTS_AT_WORK,
  AGENTS_AT_WORK_MAX,
  Agent,
  AgentId,
} from "@omp-app/contracts";
import { z } from "zod";
import { readKept, writeFileAtomic, writeKept } from "../modules/A1/fs";
import { homeFiles, NOTES_FILE } from "./home";
import { isZone } from "./next-wake";

/** A change an agent cannot take, in words for whoever asked for it. */
export class AgentRefused extends Error {}

const Kept = z.object({ revision: z.int().nonnegative(), agent: Agent });
type Kept = z.infer<typeof Kept>;
const Settings = z.object({ atWork: z.int().min(1).max(AGENTS_AT_WORK_MAX) });

const DEFINITION = "agent.json";
const SETTINGS = "settings.json";
/** Agents taken away, each folder as it was: nothing of theirs is thrown out. */
const REMOVED = ".removed";

export interface AgentStoreOptions {
  readonly now?: () => number;
  /** Told of an agent whose file could not be read: it is left out, and its file kept beside it. */
  readonly onUnreadable?: (folder: string, reason: string) => void;
}

/**
 * The agents, each in a folder of its own: `agent.json` says what it is, and its chats start in `home/`, whose files are
 * made from that at each change (`home.ts`).
 */
export class AgentStore {
  readonly folder: string;
  readonly #now: () => number;
  readonly #agents = new Map<AgentId, Kept>();
  readonly #listeners = new Set<(id: AgentId | null) => void>();
  #atWork = AGENTS_AT_WORK;
  /** One change at a time: each reads what the one before it left. */
  #changing: Promise<unknown> = Promise.resolve();

  private constructor(folder: string, now: () => number) {
    this.folder = folder;
    this.#now = now;
  }

  static async open(folder: string, options: AgentStoreOptions = {}): Promise<AgentStore> {
    const store = new AgentStore(folder, options.now ?? Date.now);
    const names = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of names) {
      const id = AgentId.safeParse(entry.name);
      if (!entry.isDirectory() || !id.success) continue;
      try {
        const kept = await readKept(join(folder, id.data, DEFINITION), null, (saved) =>
          Kept.parse(saved),
        );
        if (kept !== null && kept.agent.id === id.data) store.#agents.set(id.data, kept);
      } catch (error) {
        options.onUnreadable?.(join(folder, id.data), String(error));
      }
    }
    const settings = await readKept(join(folder, SETTINGS), null, (saved) =>
      Settings.parse(saved),
    ).catch(() => null);
    if (settings !== null) store.#atWork = settings.atWork;
    return store;
  }

  /** Hears of each change: the agent, or null for what is about all of them. */
  subscribe(listener: (id: AgentId | null) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The agents, the first made first. */
  list(): readonly Agent[] {
    return [...this.#agents.values()]
      .map(({ agent }) => agent)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  get(id: AgentId): Agent | undefined {
    return this.#agents.get(id)?.agent;
  }

  revisionOf(id: AgentId): number {
    return this.#agents.get(id)?.revision ?? 0;
  }

  /** The agent meant by an id or a name, however it is written. */
  find(said: string): Agent | undefined {
    const plain = said.trim().toLowerCase();
    return this.list().find((agent) => agent.id === plain || agent.name.toLowerCase() === plain);
  }

  /** The folder its chats start in. */
  homeOf(id: AgentId): string {
    return join(this.folder, id, "home");
  }

  /** The agent whose chats start in this folder. */
  ofFolder(folder: string): Agent | undefined {
    return this.list().find((agent) => this.homeOf(agent.id) === folder);
  }

  /** How many may work at once. */
  get atWork(): number {
    return this.#atWork;
  }

  setAtWork(atWork: number): Promise<void> {
    return this.#change(async () => {
      if (atWork === this.#atWork) return;
      await writeKept(join(this.folder, SETTINGS), { atWork });
      this.#atWork = atWork;
      this.#tell(null);
    });
  }

  /** The page its jobs leave for the next one. */
  async notesOf(id: AgentId): Promise<string> {
    const notes = await readFile(join(this.homeOf(id), NOTES_FILE), "utf8").catch(() => "");
    return notes.slice(0, AGENT_NOTES_MAX);
  }

  /** Makes an agent (`revision` null) or changes it; the same save sent again changes nothing. */
  save(given: Agent, revision: number | null): Promise<Agent> {
    return this.#change(async () => {
      const before = this.#agents.get(given.id);
      if (before !== undefined && sameAgent(before.agent, given)) return before.agent;
      if (revision === null && before !== undefined)
        throw new AgentRefused(`There is an agent "${before.agent.name}" with this id already.`);
      if (revision !== null && before === undefined)
        throw new AgentRefused("This agent was taken away meanwhile.");
      if (before !== undefined && before.revision !== revision)
        throw new AgentRefused("It was changed on another device meanwhile: look at it again.");
      const name = given.name.toLowerCase();
      if (this.list().some((other) => other.id !== given.id && other.name.toLowerCase() === name))
        throw new AgentRefused(`There is an agent called "${given.name}" already.`);
      if (new Set(given.wakes.map((wake) => wake.id)).size < given.wakes.length)
        throw new AgentRefused("Two of the things that wake it have the same id.");
      for (const wake of given.wakes)
        if (wake.kind === "time" && !isZone(wake.zone))
          throw new AgentRefused(`This server does not know the time zone "${wake.zone}".`);
      const now = this.#now();
      const agent: Agent = {
        ...given,
        createdAt: before?.agent.createdAt ?? now,
        updatedAt: now,
      };
      const kept = { revision: (before?.revision ?? 0) + 1, agent };
      // Its folder first: an agent that is there always has a home to start in.
      const home = this.homeOf(agent.id);
      await mkdir(home, { recursive: true, mode: 0o700 });
      for (const [file, text] of homeFiles(agent)) await writeFileAtomic(join(home, file), text);
      await writeKept(join(this.folder, agent.id, DEFINITION), kept);
      this.#agents.set(agent.id, kept);
      this.#tell(agent.id);
      return agent;
    });
  }

  /** Takes an agent away; its folder is put aside whole. False when there is none. */
  remove(id: AgentId): Promise<boolean> {
    return this.#change(async () => {
      if (!this.#agents.has(id)) return false;
      await mkdir(join(this.folder, REMOVED), { recursive: true, mode: 0o700 });
      await rename(join(this.folder, id), join(this.folder, REMOVED, `${id}-${this.#now()}`));
      this.#agents.delete(id);
      this.#tell(id);
      return true;
    });
  }

  #tell(id: AgentId | null): void {
    for (const listener of [...this.#listeners]) listener(id);
  }

  #change<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#changing.then(work);
    this.#changing = done.catch(() => undefined);
    return done;
  }
}

/** Whether a save says what is there already, but for the times the store writes itself. */
function sameAgent(a: Agent, b: Agent): boolean {
  const said = (agent: Agent) => JSON.stringify({ ...agent, createdAt: 0, updatedAt: 0 });
  return said(Agent.parse(a)) === said(Agent.parse(b));
}
