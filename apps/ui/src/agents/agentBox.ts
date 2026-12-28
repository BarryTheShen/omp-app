import { useEffect, useSyncExternalStore } from "react";
import { type DraftKeeper, deviceKeeper } from "../chat/drafts";

/** The box under a subagent's log: what is typed, what is on its way, and why the last message did not go. */
export interface AgentBoxState {
  readonly draft: string;
  readonly going: readonly string[];
  readonly problem: string | null;
}
const EMPTY: AgentBoxState = { draft: "", going: [], problem: null };
const keyOf = (agent: string): string => `agent:${agent}`;
const joined = (texts: readonly string[]): string =>
  texts.filter((text) => text.trim() !== "").join("\n\n");

/**
 * Each subagent's message box, over its log closed and opened again while a message is on its way, and over the app
 * ended: what it holds is kept on the device, and what was still on its way then stands in it again. The words leave the
 * box at Send and come back in front of what it holds then if they did not go; they stood there until omp's answer, up to
 * a minute on a bad line, and each further press sent them again.
 */
export class AgentBoxes {
  readonly #boxes = new Map<string, AgentBoxState>();
  readonly #listeners = new Set<() => void>();
  readonly #keeper: (() => DraftKeeper) | null;
  /** What is kept of each box opened in this run. */
  readonly #kept = new Map<string, string>();

  constructor(keeper: (() => DraftKeeper) | null = null) {
    this.#keeper = keeper;
  }

  /** What the last run left in a box comes back into it, before what was typed since. */
  open(agent: string): void {
    if (this.#keeper === null || this.#kept.has(agent)) return;
    this.#kept.set(agent, "");
    this.#keeper()
      .get(keyOf(agent))
      .then((left = "") => {
        if (left !== "") this.change(agent, { draft: joined([left, this.of(agent).draft]) });
      })
      .catch(() => undefined);
  }

  #keep(agent: string): void {
    if (this.#keeper === null) return;
    const { going, draft } = this.of(agent);
    const text = joined([...going, draft]);
    if (this.#kept.get(agent) === text) return;
    this.#kept.set(agent, text);
    const keeper = this.#keeper();
    // Kept nowhere (a private window): it holds until the app closes.
    (text === "" ? keeper.del(keyOf(agent)) : keeper.set(keyOf(agent), text)).catch(
      () => undefined,
    );
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  of(agent: string): AgentBoxState {
    return this.#boxes.get(agent) ?? EMPTY;
  }

  change(agent: string, change: Partial<AgentBoxState>): void {
    this.open(agent);
    this.#boxes.set(agent, { ...this.of(agent), ...change });
    this.#keep(agent);
    for (const listener of this.#listeners) listener();
  }

  /** Sends what the box holds with `steer`. */
  async send(agent: string, steer: (message: string) => Promise<void>): Promise<void> {
    const message = this.of(agent).draft.trim();
    if (message === "") return;
    this.change(agent, { draft: "", going: [...this.of(agent).going, message], problem: null });
    const arrived = (): readonly string[] => {
      const { going } = this.of(agent);
      const at = going.indexOf(message);
      return going.filter((_, index) => index !== at);
    };
    try {
      await steer(message);
      this.change(agent, { going: arrived() });
    } catch (failure) {
      const { draft } = this.of(agent);
      this.change(agent, {
        going: arrived(),
        draft: joined([message, draft]),
        problem: `Not sent: ${failure instanceof Error ? failure.message : String(failure)}`,
      });
    }
  }
}

export const agentBoxes = new AgentBoxes(deviceKeeper);

export function useAgentBox(agent: string): AgentBoxState {
  useEffect(() => agentBoxes.open(agent), [agent]);
  return useSyncExternalStore(agentBoxes.subscribe, () => agentBoxes.of(agent));
}
