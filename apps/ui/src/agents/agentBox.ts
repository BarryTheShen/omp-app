import { useSyncExternalStore } from "react";

/** The box under a subagent's log: what is typed, what is on its way, and why the last message did not go. */
export interface AgentBoxState {
  readonly draft: string;
  readonly going: readonly string[];
  readonly problem: string | null;
}
const EMPTY: AgentBoxState = { draft: "", going: [], problem: null };

/**
 * Each subagent's message box, for as long as the app runs: its log is closed and opened again while a message is on
 * its way. The words leave the box at Send and come back in front of what it holds then if they did not go; they stood
 * there until omp's answer, up to a minute on a bad line, and each further press sent them again.
 */
export class AgentBoxes {
  readonly #boxes = new Map<string, AgentBoxState>();
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  of(agent: string): AgentBoxState {
    return this.#boxes.get(agent) ?? EMPTY;
  }

  change(agent: string, change: Partial<AgentBoxState>): void {
    this.#boxes.set(agent, { ...this.of(agent), ...change });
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
        draft: draft.trim() === "" ? message : `${message}\n\n${draft}`,
        problem: `Not sent: ${failure instanceof Error ? failure.message : String(failure)}`,
      });
    }
  }
}

export const agentBoxes = new AgentBoxes();

export const useAgentBox = (agent: string): AgentBoxState =>
  useSyncExternalStore(agentBoxes.subscribe, () => agentBoxes.of(agent));
