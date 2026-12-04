import type {
  BeforeSubagentSpawnEventResult,
  ExtensionAgentIdentity,
  ExtensionFactory,
  ToolCallEventResult,
} from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type { SetProviderHoldsParams } from "@omp-app/contracts/chat-host";

/**
 * How long a running subagent waits at a tool call for its provider's hold to end: past a 5-hour window's reset. A
 * longer hold (a weekly window) ends the wait with a block telling it to stop and report. omp cuts a `tool_call` hook
 * off after `extensionHandlers.toolCallTimeoutMs`, which the session factory sets just above this.
 */
export const PROVIDER_HOLD_WAIT_MS = 6 * 3_600_000;

interface ProviderHoldsClock {
  readonly now: () => number;
  readonly setTimeout: (run: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

const REAL_CLOCK: ProviderHoldsClock = {
  now: Date.now,
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Tells the chat's main agent a subagent holds, with the hold's sentence. */
export type HeldNotice = (subagent: string, reason: string) => void;

/**
 * The providers the chat's usage pause holds now (#108): the server sends them (`set_provider_holds`) as the chat's
 * marks and rules reach them. The chat's own provider holds the whole chat (its pause); these hooks cover its
 * subagents on the others. A new subagent whose model is on a held provider is refused with the hold's sentence, which
 * the main agent reads as the task's error; a running one holds at its next tool call until the hold ends, and the main
 * agent is told.
 */
export class ProviderHolds {
  #holds = new Map<string, string>();
  /** Running subagents waiting at a tool call: each checks the holds again when they change. */
  readonly #waiters = new Set<() => void>();
  #notice: HeldNotice | undefined;
  readonly #clock: ProviderHoldsClock;
  readonly #waitMs: number;

  constructor(clock: ProviderHoldsClock = REAL_CLOCK, waitMs = PROVIDER_HOLD_WAIT_MS) {
    this.#clock = clock;
    this.#waitMs = waitMs;
  }

  /** Where a held subagent is reported to the main agent. */
  attach(notice: HeldNotice): void {
    this.#notice = notice;
  }

  /** Replaces the held providers; held subagents whose provider is no longer held go on. */
  set(holds: SetProviderHoldsParams["holds"]): void {
    this.#holds = new Map(holds.map(({ providerId, reason }) => [providerId, reason]));
    for (const wake of [...this.#waiters]) wake();
  }

  /** The hooks, given to omp with the session (`createAgentSession({ extensions })`). */
  readonly extension: ExtensionFactory = (api) => {
    api.on("before_subagent_spawn", (event, ctx) =>
      this.refusal(event.patterns, (spec) => ctx.models.resolve(spec)?.provider),
    );
    api.on("tool_call", (_event, ctx) => this.hold(ctx.agent, () => ctx.model?.provider));
  };

  /**
   * The refusal of a child whose first model (the one omp tries first) is on a held provider; nothing for a child that
   * inherits the chat's own model (no pattern) or whose model is not known.
   */
  refusal(
    patterns: readonly string[],
    providerOf: (spec: string) => string | undefined,
  ): BeforeSubagentSpawnEventResult | undefined {
    const first = patterns[0];
    const reason = first === undefined ? undefined : this.#reasonOf(providerOf(first));
    return reason === undefined
      ? undefined
      : { block: true, reason: `${reason} The subagent was not started.` };
  }

  /**
   * A subagent's tool call on a held provider waits until the hold ends, then runs; the main agent and an advisor are
   * never held here (the chat's own pause holds them). A hold that outlasts the wait blocks the call instead.
   */
  async hold(
    agent: Pick<ExtensionAgentIdentity, "kind" | "id" | "name">,
    providerOf: () => string | undefined,
  ): Promise<ToolCallEventResult | undefined> {
    if (agent.kind !== "sub" || agent.name === "advisor") return undefined;
    const deadline = this.#clock.now() + this.#waitMs;
    let told = false;
    for (;;) {
      const reason = this.#reasonOf(providerOf());
      if (reason === undefined) return undefined;
      if (!told) {
        told = true;
        this.#notice?.(agent.id, reason);
      }
      const left = deadline - this.#clock.now();
      if (left <= 0)
        return {
          block: true,
          reason: `${reason} This subagent has waited ${Math.round(this.#waitMs / 3_600_000)} hours for it; stop here and report what you have done so far.`,
        };
      await new Promise<void>((resolve) => {
        const wake = (): void => {
          this.#clock.clearTimeout(timer);
          this.#waiters.delete(wake);
          resolve();
        };
        const timer = this.#clock.setTimeout(wake, left);
        this.#waiters.add(wake);
      });
    }
  }

  #reasonOf(provider: string | undefined): string | undefined {
    return provider === undefined ? undefined : this.#holds.get(provider);
  }
}
