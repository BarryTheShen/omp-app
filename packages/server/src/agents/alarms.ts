import type { Agent, AgentWake } from "@omp-app/contracts";
import { nextAt } from "./next-wake";

type TimeWake = Extract<AgentWake, { kind: "time" }>;

/** A set time that passed while the server was off still gives its job once, when it is not older than this. */
export const LATE_AT_MOST_MS = 12 * 60 * 60_000;
/** The longest sleep: a clock that was set, or a computer that slept, is noticed within this. */
const LOOK_AT_LEAST_MS = 10 * 60_000;
/** A job that could not be given is given again after this. */
const AGAIN_MS = 60_000;

export interface AlarmsDeps {
  readonly now: () => number;
  readonly agents: () => readonly Agent[];
  /** Until when the set times were looked at, kept over a restart; null: never. */
  readonly lookedUntil: () => Promise<number | null>;
  readonly keepLookedUntil: (at: number) => Promise<void>;
  /** Gives the job of a set time that came: `at` names it, so that it is given once. */
  readonly ring: (agent: Agent, wake: TimeWake, at: number) => Promise<void>;
  readonly onProblem: (problem: string) => void;
}

/** The set times that came after `since`, up to `now`: of each wake the last one, if it is not too old to matter. */
export function rung(
  agents: readonly Agent[],
  since: number,
  now: number,
): readonly { readonly agent: Agent; readonly wake: TimeWake; readonly at: number }[] {
  return agents
    .filter((agent) => agent.on)
    .flatMap((agent) =>
      agent.wakes.flatMap((wake) => {
        if (!wake.on || wake.kind !== "time") return [];
        // A time that had passed when the person set it is one for the next day.
        let at = nextAt(wake, Math.max(since, now - LATE_AT_MOST_MS, agent.updatedAt));
        if (at > now) return [];
        for (let next = nextAt(wake, at); next <= now; next = nextAt(wake, at)) at = next;
        return [{ agent, wake, at }];
      }),
    );
}

/** Rings the agents' set times: one timer, set to the next of them, and set again at each change of an agent. */
export class Alarms {
  readonly #deps: AlarmsDeps;
  #since = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #looking: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(deps: AlarmsDeps) {
    this.#deps = deps;
  }

  async start(): Promise<void> {
    this.#since = (await this.#deps.lookedUntil().catch(() => null)) ?? this.#deps.now();
    await this.look();
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
  }

  /** Rings what has come and waits for the next; also after an agent changed. */
  look(): Promise<void> {
    this.#looking = this.#looking.then(() => this.#look());
    return this.#looking;
  }

  async #look(): Promise<void> {
    if (this.#closed) return;
    clearTimeout(this.#timer);
    const now = this.#deps.now();
    let soonest = 0;
    try {
      for (const { agent, wake, at } of rung(this.#deps.agents(), this.#since, now))
        await this.#deps.ring(agent, wake, at);
      this.#since = now;
      await this.#deps.keepLookedUntil(now);
    } catch (error) {
      soonest = AGAIN_MS;
      this.#deps.onProblem(error instanceof Error ? error.message : String(error));
    }
    if (this.#closed) return;
    const next = this.#deps
      .agents()
      .filter((agent) => agent.on)
      .flatMap((agent) =>
        agent.wakes.flatMap((wake) =>
          wake.on && wake.kind === "time" ? [nextAt(wake, this.#since)] : [],
        ),
      );
    const wait = Math.min(
      LOOK_AT_LEAST_MS,
      ...next.map((at) => Math.max(soonest, at - this.#deps.now())),
    );
    this.#timer = setTimeout(() => void this.look(), wait);
  }
}
