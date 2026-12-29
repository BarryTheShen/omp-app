import {
  type ThreadId,
  USAGE_BUDGET_HOLD_RULE,
  type UsageActivityAction,
  UsageActivityEntry,
  type UsageLimitsResult,
  type UsagePaceResult,
  type UsagePauseHold,
  UsagePauseReason,
  UsageRule,
  type UsageRuleHeld,
  UsageRuleScope,
} from "@omp-app/contracts";
import type { Logger } from "../../logging/logger";
import { readKept, writeKept } from "../../modules/A1/fs";
import type { ProcessTimer } from "../../process/omp-process";
import {
  FIVE_HOUR_MS,
  fullestWindow,
  type HeldFor,
  type Holding,
  holdingConditions,
  inHours,
  type ProviderReading,
  RESUME_GRACE_MS,
  type UsageConditions,
  WEEK_MS,
  windowOf,
} from "./usage-rules";

/** The window a chat's own mark watches: its provider's 5-hour window (#2781). */
export const USAGE_PAUSE_WINDOW_MS = FIVE_HOUR_MS;
/** A held chat resumes this long after its window's reset, once the provider counts the new window. */
export const USAGE_PAUSE_RESUME_GRACE_MS = RESUME_GRACE_MS;
/** A resume due while the server was down runs this long after the server is back, once the chats' hosts reconnected. */
export const USAGE_PAUSE_AFTER_START_MS = 30_000;
/** How often the rules with hours are judged, so their chats pause and continue on the minute (#2836). */
export const USAGE_RULES_TICK_MS = 60_000;
/** A held chat whose omp did not take its resume is looked at again after this. */
export const USAGE_RESUME_AGAIN_MS = 60_000;
/** Freed chats of agents go on after the person's, this long after them and after one another. */
export const USAGE_AGENTS_APART_MS = 2 * 60_000;
/** A hand resume of a chat held for a reason with no expected end keeps it running this long at most. */
const OVERRIDE_FALLBACK_MS = FIVE_HOUR_MS;

/** A chat's mark: pause at `percent` of its provider's 5-hour window; `folder` lists it with the folder's chats. */
export interface UsagePauseMark {
  readonly percent: number;
  readonly folder: string;
}

/** A chat's budget (#14): pause once its own part of its provider's 5-hour window reaches `percent`. */
export interface UsageBudget {
  readonly percent: number;
  readonly folder: string;
}

/** A provider the chat's conditions hold now, until when (null: no expected end), and why (#108). */
export interface ProviderHold {
  readonly providerId: string;
  readonly until: number | null;
  readonly reason: UsagePauseReason;
}

const HOLD_WHY: Record<UsagePauseReason, string> = {
  five_hour: "its 5-hour window is at this chat's limit",
  weekly: "its weekly window is at this chat's limit",
  pace: "its use is ahead of this chat's pace limit",
  hours: "these are this chat's paused hours",
};

/** What the chat's agents read of a provider hold (#108): the provider, why, and until when in the server's zone. */
export function providerHoldSentence(hold: ProviderHold, timeZone: string): string {
  const until =
    hold.until === null
      ? "with no set end"
      : `until ${new Intl.DateTimeFormat("en-US", {
          timeZone,
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
          timeZoneName: "short",
        }).format(hold.until)}`;
  return `The usage pause holds ${hold.providerId} for this chat (${HOLD_WHY[hold.reason]}) ${until}.`;
}

/** What is kept beside the pause's own file (#14): the chats' budgets, and who each rule pauses. */
export interface UsagePauseExtras {
  readonly budgets: ReadonlyMap<ThreadId, UsageBudget>;
  readonly scopes: ReadonlyMap<string, UsageRuleScope>;
}

const NO_EXTRAS: UsagePauseExtras = { budgets: new Map(), scopes: new Map() };

/**
 * Hand resumes (#2836): for each chat resumed by hand while held, each condition that held it and until when it does
 * not pause the chat again (epoch ms: when that condition next starts, as a window's reset or the next day's hours).
 */
export type UsagePauseOverrides = ReadonlyMap<ThreadId, ReadonlyMap<UsagePauseReason, number>>;

/** What is kept on disk: the marks, the rules, the holds not ended yet, and the hand resumes still running. */
export interface UsagePauseKept {
  readonly marks: ReadonlyMap<ThreadId, UsagePauseMark>;
  readonly holds: ReadonlyMap<ThreadId, UsagePauseHold>;
  readonly rules: readonly UsageRule[];
  readonly overrides: UsagePauseOverrides;
  /** What the usage pause did, oldest first: the last `USAGE_ACTIVITY_KEPT` things (#2836). */
  readonly activity: readonly UsageActivityEntry[];
}

/** How many things the usage pause did are kept for the dashboard's activity. */
export const USAGE_ACTIVITY_KEPT = 200;

export interface UsagePauseDeps {
  readonly now: () => number;
  readonly timer: ProcessTimer;
  readonly load: () => Promise<UsagePauseKept>;
  readonly save: (kept: UsagePauseKept) => Promise<void>;
  /** The provider of the model the chat runs now; null when its omp is not running. */
  readonly providerOf: (threadId: ThreadId) => Promise<string | null>;
  /** Holds the chat's agents at their next step, as omp's `/pause`; false when its omp is not running. */
  readonly pause: (threadId: ThreadId) => Promise<boolean>;
  readonly resume: (threadId: ThreadId) => Promise<boolean>;
  /** Whether the chat is paused now, whoever paused it (the pause the chat's host reports). */
  readonly isPaused: (threadId: ThreadId) => boolean;
  /** The folder of a chat the server runs: a rule's chat has no mark to say it (#2836). */
  readonly folderOf?: (threadId: ThreadId) => string | undefined;
  /** Each window's pace from the server's readings (#2836): a rule's pace condition reads its 5-hour window's. */
  readonly pace?: () => UsagePaceResult;
  /**
   * A chat's own part of a 5-hour window by what that is counted under (`UsageShares`), or the largest of its parts with
   * none named; null when it has none (#14).
   */
  readonly shareOf?: (threadId: ThreadId, meter?: string) => number | null;
  /** The budgets and the rules' scopes kept before the server started, in a file of their own (#14); none when absent. */
  readonly loadExtras?: () => Promise<UsagePauseExtras>;
  readonly saveExtras?: (extras: UsagePauseExtras) => Promise<void>;
  /** The chats the server runs now: a rule for every chat pauses each of them (#14). */
  readonly chats?: () => readonly ThreadId[];
  /** Whether a chat is an agent's (`agents/`): the person's go on before it. */
  readonly isAgents?: (threadId: ThreadId) => boolean;
  /**
   * Whether the limits of the accounts a chat spends are read: omp's are, and all when absent. The clock alone holds a chat
   * of a harness that reads none.
   */
  readonly isMetered?: (threadId: ThreadId) => boolean;
  /**
   * What the readings, the pace and the parts count a provider's windows under for this chat: another harness may be signed
   * in to the same provider with another account. By the provider's id when absent.
   */
  readonly meterOf?: (threadId: ThreadId, providerId: string) => string;
  /** The time zone of the rules' hours: the server's own unless given. */
  readonly timeZone?: string;
  readonly logger?: Logger;
}

/** Hears a chat's mark or hold change: `percent` null when it is not marked, `hold` null while it is not held. */
export type UsagePauseListener = (
  threadId: ThreadId,
  folder: string,
  percent: number | null,
  hold: UsagePauseHold | null,
) => void;

const EMPTY: UsagePauseKept = {
  marks: new Map(),
  holds: new Map(),
  rules: [],
  overrides: new Map(),
  activity: [],
};

/** A condition that holds for a chat, with the rule it is from (none for the chat's own mark). */
type RuleHolding = Holding & { readonly rule: string | undefined };

/** What a hold holds its chat for, and until when it expected that (a hold kept before rules is a mark's 5-hour one). */
function heldFor(hold: UsagePauseHold): HeldFor {
  return { reason: hold.reason ?? "five_hour", until: hold.until };
}

/** Of the conditions that hold, the one a hold names: the one expected to last longest, an open-ended one first. */
function longest(holding: readonly RuleHolding[]): RuleHolding | undefined {
  let best: RuleHolding | undefined;
  for (const candidate of holding) {
    if (best === undefined) best = candidate;
    else if (best.until !== null && (candidate.until === null || candidate.until > best.until))
      best = candidate;
  }
  return best;
}

/** Of the conditions that hold, when the first is expected to end: then the chat is judged again. */
function earliest(holding: readonly RuleHolding[]): number | null {
  let first: number | null = null;
  for (const { until } of holding) {
    if (until !== null && (first === null || until < first)) first = until;
  }
  return first;
}

/**
 * The usage pause (#2781 part 3) and the usage rules (#2836). A chat pauses (omp's `/pause`: its agents hold at their
 * next step) while a condition holds that it is marked or listed for: its own mark (its provider's 5-hour window at the
 * mark's percent, 95% unless set otherwise), or a rule's (the 5-hour or weekly window at a percent, the 5-hour window's
 * pace heading past a percent before its reset, the clock in given hours). The pause keeps a hold on it, which names
 * the condition expected to last longest, and the chat continues once no condition holds: at a reading under the
 * limits, at a window's reset plus `USAGE_PAUSE_RESUME_GRACE_MS` (read or not), at the end of the hours. A reading
 * older than `STALE_READING_MS` continues nothing. All chats freed at once go on at once, but for the agents': those
 * follow one after another. A chat that was paused already is left alone; one resumed by anyone else while held ends its
 * hold, and the conditions that held it do not pause it again until they next start (a window's reset, the next day's
 * hours). Unmarking a chat, or taking it out of every rule, continues it. Marks, rules, holds and hand resumes are kept on
 * disk; a resume that fell due while the server was down runs `USAGE_PAUSE_AFTER_START_MS` after it is back.
 */
export class UsagePause {
  readonly #deps: UsagePauseDeps;
  readonly #zone: string;
  readonly #marks = new Map<ThreadId, UsagePauseMark>();
  /** The chats' budgets of their provider's 5-hour window (#14). */
  readonly #budgets = new Map<ThreadId, UsageBudget>();
  /** Who each rule pauses, when not just the chats it lists (#14). */
  readonly #scopes = new Map<string, UsageRuleScope>();
  readonly #rules = new Map<string, UsageRule>();
  readonly #holds = new Map<ThreadId, UsagePauseHold>();
  readonly #overrides = new Map<ThreadId, Map<UsagePauseReason, number>>();
  readonly #timers = new Map<ThreadId, { readonly handle: unknown; readonly at: number }>();
  /** When each agent's chat that nothing holds any more goes on. */
  readonly #turns = new Map<ThreadId, number>();
  readonly #listeners = new Set<UsagePauseListener>();
  readonly #judged = new Set<() => void>();
  /** Chats being resumed here now: their resume is not one by hand. */
  readonly #releasing = new Set<ThreadId>();
  /** What the usage pause did, oldest first. */
  #activity: UsageActivityEntry[] = [];
  /**
   * The last usage read of each harness's accounts (omp's under none) and when the server got it, so a mark or rule set or
   * changed is judged at once.
   */
  readonly #usage = new Map<
    string | undefined,
    { readonly result: UsageLimitsResult; readonly receivedAt: number }
  >();
  #tick: unknown = null;
  /** Judgments run one after another: each asks chats for their provider and pauses or resumes them. */
  #judging: Promise<void> = Promise.resolve();
  #saving: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(deps: UsagePauseDeps) {
    this.#deps = deps;
    this.#zone = deps.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  }

  /** The time zone of the rules' hours. */
  get timeZone(): string {
    return this.#zone;
  }

  /** Takes up the marks, rules, holds and hand resumes kept before the server started. */
  async restore(): Promise<void> {
    const kept = await this.#deps.load().catch((failure: unknown) => {
      this.#deps.logger?.warn("usage_pause.load_failed", { error: String(failure) });
      return EMPTY;
    });
    for (const [threadId, mark] of kept.marks) this.#marks.set(threadId, mark);
    const extras = await (this.#deps.loadExtras?.() ?? Promise.resolve(NO_EXTRAS)).catch(
      (failure: unknown) => {
        this.#deps.logger?.warn("usage_pause.extras_load_failed", { error: String(failure) });
        return NO_EXTRAS;
      },
    );
    for (const [threadId, budget] of extras.budgets) this.#budgets.set(threadId, budget);
    for (const [id, scope] of extras.scopes) this.#scopes.set(id, scope);
    for (const rule of kept.rules) this.#rules.set(rule.id, rule);
    const now = this.#deps.now();
    for (const [threadId, reasons] of kept.overrides) {
      const live = new Map([...reasons].filter(([, until]) => until > now));
      if (live.size > 0) this.#overrides.set(threadId, live);
    }
    const earliest = now + USAGE_PAUSE_AFTER_START_MS;
    for (const [threadId, hold] of kept.holds) {
      if (!this.#watched(threadId)) continue;
      this.#holds.set(threadId, hold);
      if (hold.until !== null) this.#schedule(threadId, Math.max(hold.until, earliest));
    }
    this.#activity = kept.activity.slice(-USAGE_ACTIVITY_KEPT);
    this.#ticking();
  }

  /** The chats of a folder that are marked, with their limits and holds. */
  marksIn(folder: string): readonly {
    readonly id: ThreadId;
    readonly percent: number;
    readonly hold: UsagePauseHold | null;
  }[] {
    return [...this.#marks]
      .filter(([, mark]) => mark.folder === folder)
      .map(([id, mark]) => ({ id, percent: mark.percent, hold: this.#holds.get(id) ?? null }));
  }

  /** The rules, each with the chats it holds now and why. */
  rules(): readonly { readonly rule: UsageRule; readonly held: readonly UsageRuleHeld[] }[] {
    return [...this.#rules.values()].map((rule) => ({
      rule,
      held: [...this.#holds].flatMap(([id, hold]) =>
        hold.rule === rule.id
          ? [{ id, reason: hold.reason ?? "five_hour", until: hold.until }]
          : [],
      ),
    }));
  }

  /**
   * Marks the chat to pause at `percent` of its provider's 5-hour window, or unmarks it (`null`). The new limit is
   * judged against the last read at once: a lower one can pause the chat now, a higher one can end its hold.
   */
  setMark(threadId: ThreadId, folder: string, percent: number | null): Promise<void> {
    return this.#queue(async () => {
      if (percent === null) {
        const mark = this.#marks.get(threadId);
        if (mark === undefined) return;
        this.#marks.delete(threadId);
        this.#deps.logger?.info("usage_pause.unmarked", { threadId });
      } else {
        this.#marks.set(threadId, { percent, folder });
        this.#deps.logger?.info("usage_pause.marked", { threadId, percent });
      }
      this.#keep();
      this.#notify(threadId, folder);
      await this.#judge([threadId]);
    });
  }

  /** The chats' budgets (#14). */
  budgets(): ReadonlyMap<ThreadId, UsageBudget> {
    return this.#budgets;
  }

  /** Whether the chat is marked to pause at its usage limit or has a budget: a setting only this server holds for it. */
  hasMarkOrBudget(threadId: ThreadId): boolean {
    return this.#marks.has(threadId) || this.#budgets.has(threadId);
  }

  /**
   * For each provider of the last usage reading, the hold the chat's own conditions (its mark, its budget, the rules
   * that reach it) would put on a model of that provider now: the chat's subagents on a provider other than its own
   * are refused while it holds (#108). Of omp's accounts, as its program alone takes them. Empty for a chat nothing
   * watches or before the first reading.
   */
  holdsFor(threadId: ThreadId): readonly ProviderHold[] {
    const result = this.#usage.get(undefined)?.result;
    if (result === undefined || result.state !== "ready" || !this.#watched(threadId)) return [];
    const now = this.#deps.now();
    return result.providers.flatMap(({ providerId }) => {
      const named = longest(this.#holding(threadId, providerId, null, now));
      return named === undefined ? [] : [{ providerId, until: named.until, reason: named.reason }];
    });
  }

  /**
   * Gives the chat a budget of `percent` of its provider's 5-hour window, or removes it (`null`) (#14). It is judged
   * against the chat's part at once: a part already past it pauses the chat now, a higher budget can end its hold.
   */
  setBudget(threadId: ThreadId, folder: string, percent: number | null): Promise<void> {
    return this.#queue(async () => {
      if (percent === null) {
        if (!this.#budgets.delete(threadId)) return;
        this.#deps.logger?.info("usage_pause.budget_removed", { threadId });
      } else {
        this.#budgets.set(threadId, { percent, folder });
        this.#deps.logger?.info("usage_pause.budget_set", { threadId, percent });
      }
      await this.#keepExtras();
      await this.#judge([threadId]);
    });
  }

  /** Who each rule pauses, when not just the chats it lists (#14). */
  scopes(): ReadonlyMap<string, UsageRuleScope> {
    return this.#scopes;
  }

  /**
   * Sets who a rule pauses (#14): the chats it lists, or every chat the server runs, on any provider or one. The chats
   * it reached before and those it reaches now are judged at once.
   */
  setRuleScope(id: string, scope: UsageRuleScope): Promise<void> {
    const parsed = UsageRuleScope.parse(scope);
    return this.#queue(async () => {
      const before = this.#scopes.get(id);
      if (!parsed.everyChat && parsed.provider === null) this.#scopes.delete(id);
      else this.#scopes.set(id, parsed);
      this.#deps.logger?.info("usage_pause.rule_scope_set", {
        rule: id,
        chats: parsed.everyChat ? "every chat" : "listed",
        provider: parsed.provider ?? "any",
      });
      await this.#keepExtras();
      const listed = this.#rules.get(id)?.chats ?? [];
      const every = before?.everyChat === true || parsed.everyChat ? this.#runningChats() : [];
      await this.#judge([...new Set([...listed, ...every, ...this.#holds.keys()])]);
    });
  }

  /** Adds a rule, or replaces the one with its id, and judges its chats (and those it no longer lists) at once. */
  setRule(rule: UsageRule): Promise<void> {
    const parsed = UsageRule.parse(rule);
    return this.#queue(async () => {
      const before = this.#rules.get(parsed.id);
      this.#rules.set(parsed.id, parsed);
      this.#deps.logger?.info("usage_pause.rule_set", {
        rule: parsed.id,
        chats: parsed.chats.length,
      });
      this.#keep();
      this.#ticking();
      const every = this.#scopes.get(parsed.id)?.everyChat === true ? this.#runningChats() : [];
      await this.#judge([...new Set([...(before?.chats ?? []), ...parsed.chats, ...every])]);
    });
  }

  /** Removes a rule and its scope: the chats it held continue, unless another rule, a mark or a budget holds them. */
  removeRule(id: string): Promise<void> {
    return this.#queue(async () => {
      const rule = this.#rules.get(id);
      if (rule === undefined) return;
      this.#rules.delete(id);
      const every = this.#scopes.get(id)?.everyChat === true ? this.#runningChats() : [];
      if (this.#scopes.delete(id)) await this.#keepExtras();
      this.#deps.logger?.info("usage_pause.rule_removed", { rule: id });
      this.#keep();
      this.#ticking();
      await this.#judge([...new Set([...rule.chats, ...every])]);
    });
  }

  /** Writes the budgets and the rules' scopes to their own file (#14). */
  async #keepExtras(): Promise<void> {
    const extras = { budgets: new Map(this.#budgets), scopes: new Map(this.#scopes) };
    await this.#deps.saveExtras?.(extras).catch((failure: unknown) => {
      this.#deps.logger?.warn("usage_pause.extras_save_failed", { error: String(failure) });
    });
  }

  /** The held chats, each with its hold, the one held longest first. */
  held(): readonly { readonly id: ThreadId; readonly hold: UsagePauseHold }[] {
    return [...this.#holds].map(([id, hold]) => ({ id, hold }));
  }

  /** Whether a mark, a budget or a rule holds the chat now (#14: a queued task waits for it). */
  isHeld(threadId: ThreadId): boolean {
    return this.#holds.has(threadId);
  }

  /** When the 5-hour window counted under `meter` next resets, by the last reading (#14); null when no reading says. */
  resetOf(meter: string): number | null {
    return this.#reading(meter)?.fiveHour?.resetsAt ?? null;
  }

  /**
   * Continues a held chat now, before its hold ends: as a hand resume, the conditions that hold it do not pause it
   * again until they next start.
   */
  continueNow(threadId: ThreadId): Promise<void> {
    return this.#queue(async () => {
      const hold = this.#holds.get(threadId);
      if (hold === undefined) return;
      this.#putOff(threadId, hold);
      await this.#release(threadId, "continued_now", "continued_now");
    });
  }

  /** Skips a held chat's continuing: it stays paused, and the rules let it be until it is resumed by hand. */
  skip(threadId: ThreadId): Promise<void> {
    return this.#queue(async () => {
      const hold = this.#holds.get(threadId);
      if (hold === undefined) return;
      this.#log(threadId, "skipped", hold);
      this.#endHold(threadId, "skipped");
    });
  }

  /**
   * A fresh usage read, of `harness`'s accounts when given, else of omp's: chats a condition holds for pause, held ones
   * none holds for any more continue.
   */
  onUsage(result: UsageLimitsResult, harness?: string): Promise<void> {
    if (result.state !== "ready") return Promise.resolve();
    this.#usage.set(harness, { result, receivedAt: this.#deps.now() });
    return this.#queue(() => this.#judge(this.#watchedChats()));
  }

  /**
   * The chat's model changed (its model, its role's, a preset): a held chat is judged again at once on the provider it
   * runs on now, so one moved off the provider whose limit held it continues without waiting for the next usage read.
   */
  onModelChanged(threadId: ThreadId): Promise<void> {
    if (!this.#holds.has(threadId)) return Promise.resolve();
    return this.#queue(() => this.#judge([threadId]));
  }

  /**
   * A held chat's hold, on the provider of the model its omp runs now; kept as it is when omp does not say (not
   * running). A changed provider is saved with the hold, so the chat's notice names it.
   */
  async #currentHold(threadId: ThreadId, hold: UsagePauseHold): Promise<UsagePauseHold> {
    const providerId = await this.#deps.providerOf(threadId).catch(() => null);
    if (providerId === null || providerId === hold.providerId) return hold;
    const moved: UsagePauseHold = { ...hold, providerId };
    this.#holds.set(threadId, moved);
    this.#deps.logger?.info("usage_pause.provider_changed", {
      threadId,
      from: hold.providerId,
      to: providerId,
    });
    this.#keep();
    this.#notifyHold(threadId);
    return moved;
  }

  /**
   * The chat's pause changed. A held chat running again was resumed by someone else: the rule lets it be, and the
   * conditions that held it do not pause it again until they next start.
   */
  onPauseChanged(threadId: ThreadId, pausedAt: number | null): void {
    if (pausedAt !== null || this.#releasing.has(threadId)) return;
    const hold = this.#holds.get(threadId);
    if (hold === undefined) return;
    this.#putOff(threadId, hold);
    this.#log(threadId, "resumed_by_hand", hold);
    this.#endHold(threadId, "resumed_elsewhere");
  }

  /** What the usage pause did, newest first. */
  activity(): readonly UsageActivityEntry[] {
    return [...this.#activity].reverse();
  }

  /** Notes what the usage pause did with a chat, with the condition and rule that held it. */
  #log(threadId: ThreadId, action: UsageActivityAction, hold: UsagePauseHold | undefined): void {
    this.#activity.push({
      at: this.#deps.now(),
      id: threadId,
      action,
      reason: hold?.reason ?? (hold === undefined ? null : "five_hour"),
      rule: hold?.rule ?? null,
    });
    if (this.#activity.length > USAGE_ACTIVITY_KEPT)
      this.#activity.splice(0, this.#activity.length - USAGE_ACTIVITY_KEPT);
  }

  /** A held chat resumed by hand: each condition that holds it does not pause it again until it next starts. */
  #putOff(threadId: ThreadId, hold: UsagePauseHold): void {
    const now = this.#deps.now();
    const reasons = this.#overrides.get(threadId) ?? new Map<UsagePauseReason, number>();
    for (const holding of this.#holding(threadId, hold.providerId, heldFor(hold), now)) {
      reasons.set(holding.reason, holding.until ?? now + OVERRIDE_FALLBACK_MS);
    }
    if (reasons.size > 0) this.#overrides.set(threadId, reasons);
  }

  /** The chat moved to omp's new id for it: its mark, its place in the rules, its hold and hand resumes go with it. */
  move(from: ThreadId, to: ThreadId): void {
    const mark = this.#marks.get(from);
    if (mark !== undefined) {
      this.#marks.delete(from);
      this.#marks.set(to, mark);
    }
    for (const rule of this.#rules.values()) {
      if (rule.chats.includes(from))
        this.#rules.set(rule.id, {
          ...rule,
          chats: rule.chats.map((id) => (id === from ? to : id)),
        });
    }
    const overrides = this.#overrides.get(from);
    if (overrides !== undefined) {
      this.#overrides.delete(from);
      this.#overrides.set(to, overrides);
    }
    const hold = this.#holds.get(from);
    if (hold !== undefined) {
      this.#holds.delete(from);
      this.#holds.set(to, hold);
      this.#clearTimer(from);
      if (hold.until !== null) this.#schedule(to, hold.until);
    }
    this.#keep();
    const budget = this.#budgets.get(from);
    if (budget !== undefined) {
      this.#budgets.delete(from);
      this.#budgets.set(to, budget);
      void this.#keepExtras().catch((failure: unknown) =>
        this.#deps.logger?.warn("usage_pause.extras_save_failed", { error: String(failure) }),
      );
    }
    const folder = mark?.folder ?? this.#deps.folderOf?.(to);
    if (folder === undefined) return;
    this.#notify(from, folder, null, null);
    this.#notify(to, folder);
  }

  /** Calls `listener` each time a chat's mark or hold changes; the returned function stops it. */
  onChange(listener: UsagePauseListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Calls `listener` after each change has been judged (a usage read, a mark, budget or rule change, a timer), when
   * what `holdsFor` answers may have changed (#108); the returned function stops it.
   */
  onJudged(listener: () => void): () => void {
    this.#judged.add(listener);
    return () => {
      this.#judged.delete(listener);
    };
  }

  /** Stops every timer; the marks, rules and holds stay on disk for the next start. */
  close(): void {
    this.#closed = true;
    for (const timer of this.#timers.values()) this.#deps.timer.clearTimeout(timer.handle);
    this.#timers.clear();
    if (this.#tick !== null) this.#deps.timer.clearTimeout(this.#tick);
    this.#tick = null;
  }

  /** Whether an enabled rule pauses the chat (#14): it lists it or is for every chat, and is for any provider or its. */
  #ruleApplies(rule: UsageRule, threadId: ThreadId, providerId?: string): boolean {
    if (!rule.enabled) return false;
    const scope = this.#scopes.get(rule.id);
    if (scope?.everyChat !== true && !rule.chats.includes(threadId)) return false;
    return (
      scope === undefined ||
      scope.provider === null ||
      providerId === undefined ||
      scope.provider === providerId
    );
  }

  /** The chats the server runs now, for the rules for every chat. */
  #runningChats(): readonly ThreadId[] {
    return this.#deps.chats?.() ?? [];
  }

  /** Whether the chat is marked, has a budget, or an enabled rule reaches it (its provider is asked later). */
  #watched(threadId: ThreadId): boolean {
    return (
      this.#marks.has(threadId) ||
      this.#budgets.has(threadId) ||
      [...this.#rules.values()].some((rule) => this.#ruleApplies(rule, threadId))
    );
  }

  /** The chats a mark, a budget or a rule watches (every running chat with a rule for every chat), and those held. */
  #watchedChats(): ThreadId[] {
    const chats = new Set<ThreadId>([
      ...this.#marks.keys(),
      ...this.#budgets.keys(),
      ...this.#holds.keys(),
    ]);
    for (const rule of this.#rules.values()) for (const id of rule.chats) chats.add(id);
    const everyChat = [...this.#rules.values()].some(
      (rule) => rule.enabled && this.#scopes.get(rule.id)?.everyChat === true,
    );
    if (everyChat) for (const id of this.#runningChats()) chats.add(id);
    return [...chats];
  }

  /**
   * The conditions the chat is watched for: its mark's, its budget's, and each enabled rule's that reaches it, on
   * `providerId` when given (without it, a rule for one provider counts, so the provider is asked). Of a chat the readings
   * say nothing about, a rule's hours.
   */
  #conditionsOf(
    threadId: ThreadId,
    providerId?: string,
  ): { readonly rule: string | undefined; readonly conditions: UsageConditions }[] {
    const mark = this.#marks.get(threadId);
    const budget = this.#budgets.get(threadId);
    const none = { fiveHourAt: null, weeklyAt: null, paceAt: null, hours: null } as const;
    const rules = [...this.#rules.values()].filter((rule) =>
      this.#ruleApplies(rule, threadId, providerId),
    );
    if (this.#deps.isMetered?.(threadId) === false)
      return rules.map(({ id, hours }) => ({ rule: id, conditions: { ...none, hours } }));
    return [
      ...(mark === undefined
        ? []
        : [{ rule: undefined, conditions: { ...none, fiveHourAt: mark.percent } }]),
      ...(budget === undefined
        ? []
        : [{ rule: USAGE_BUDGET_HOLD_RULE, conditions: { ...none, shareAt: budget.percent } }]),
      ...rules.map((rule) => ({ rule: rule.id, conditions: rule })),
    ];
  }

  /**
   * The windows counted under `meter` in the last reading that has them (its accounts counted `together` or by the
   * fullest) and their pace.
   */
  #reading(meter: string, together = false): ProviderReading | undefined {
    for (const { result, receivedAt } of this.#usage.values()) {
      const fiveHour = windowOf(result, meter, FIVE_HOUR_MS, together);
      const weekly = windowOf(result, meter, WEEK_MS, together);
      if (fiveHour === undefined && weekly === undefined) continue;
      const pace =
        fiveHour === undefined
          ? undefined
          : this.#deps
              .pace?.()
              .windows.find(
                (window) => window.providerId === meter && window.label === fiveHour.label,
              );
      return { fiveHour, weekly, atReset: pace?.atReset ?? null, receivedAt };
    }
    return undefined;
  }

  /** The conditions that hold for the chat on `providerId` at `now`, less those a hand resume put off. */
  #holding(
    threadId: ThreadId,
    providerId: string,
    heldFor: HeldFor | null,
    now: number,
  ): RuleHolding[] {
    const meter = this.#deps.meterOf?.(threadId, providerId) ?? providerId;
    const readings = new Map<boolean, ProviderReading | undefined>();
    const readingOf = (together: boolean): ProviderReading | undefined => {
      if (!readings.has(together)) readings.set(together, this.#reading(meter, together));
      return readings.get(together);
    };
    const overrides = this.#overrides.get(threadId);
    const share = this.#deps.shareOf?.(threadId, meter) ?? null;
    return this.#conditionsOf(threadId, providerId).flatMap(({ rule, conditions }) =>
      holdingConditions(
        conditions,
        readingOf(conditions.accounts === "together"),
        now,
        this.#zone,
        heldFor,
        share,
      )
        .filter(({ reason }) => (overrides?.get(reason) ?? 0) <= now)
        .map((holding) => ({ ...holding, rule })),
    );
  }

  /** Whether any condition the chat is listed for could hold now, whatever its provider: else its provider is not asked. */
  #mayHold(threadId: ThreadId, now: number): boolean {
    const read = [...this.#usage.values()].map(({ result }) => result);
    const fullest = (length: number): number =>
      Math.max(0, ...read.map((result) => fullestWindow(result, length)));
    const fiveHour = fullest(FIVE_HOUR_MS);
    const weekly = fullest(WEEK_MS);
    const share = this.#deps.shareOf?.(threadId) ?? 0;
    return this.#conditionsOf(threadId).some(
      ({ conditions }) =>
        (conditions.hours !== null && inHours(now, conditions.hours, this.#zone)) ||
        (conditions.fiveHourAt !== null && fiveHour >= conditions.fiveHourAt) ||
        (conditions.weeklyAt !== null && weekly >= conditions.weeklyAt) ||
        (conditions.shareAt !== undefined &&
          conditions.shareAt !== null &&
          share >= conditions.shareAt) ||
        (conditions.paceAt !== null && read.length > 0 && this.#deps.pace !== undefined),
    );
  }

  /** Pauses the chats a condition holds for, and lets go together, at the end, every held one that none holds for. */
  async #judge(threadIds: readonly ThreadId[]): Promise<void> {
    const freed: ThreadId[] = [];
    for (const threadId of threadIds) {
      if (this.#closed) return;
      const now = this.#deps.now();
      const overrides = this.#overrides.get(threadId);
      if (overrides !== undefined) {
        for (const [reason, until] of overrides) if (until <= now) overrides.delete(reason);
        if (overrides.size === 0) this.#overrides.delete(threadId);
      }
      const hold = this.#holds.get(threadId);
      if (hold !== undefined) {
        // Unmarked, or out of every enabled rule.
        if (!this.#watched(threadId)) {
          await this.#release(threadId, "unwatched");
          continue;
        }
        // Judged on the model it runs now: a chat whose model moved to another provider is held by that one's window.
        const current = await this.#currentHold(threadId, hold);
        const holding = this.#holding(threadId, current.providerId, heldFor(current), now);
        if (holding.length === 0) freed.push(threadId);
        else {
          this.#turns.delete(threadId);
          this.#rehold(threadId, current, holding);
        }
        continue;
      }
      if (
        !this.#watched(threadId) ||
        this.#deps.isPaused(threadId) ||
        !this.#mayHold(threadId, now)
      )
        continue;
      const providerId = await this.#deps.providerOf(threadId).catch(() => null);
      if (providerId === null) continue;
      const holding = this.#holding(threadId, providerId, null, now);
      const named = longest(holding);
      if (named === undefined) continue;
      const paused = await this.#deps.pause(threadId).catch((failure: unknown) => {
        this.#deps.logger?.warn("usage_pause.pause_failed", { threadId, error: String(failure) });
        return false;
      });
      if (!paused || !this.#watched(threadId)) continue;
      const next: UsagePauseHold = {
        providerId,
        until: named.until,
        reason: named.reason,
        ...(named.rule === undefined ? {} : { rule: named.rule }),
        since: this.#deps.now(),
      };
      this.#holds.set(threadId, next);
      this.#log(threadId, "paused", next);
      const at = earliest(holding);
      if (at !== null) this.#schedule(threadId, at);
      this.#deps.logger?.info("usage_pause.held", {
        threadId,
        providerId,
        reason: named.reason,
        rule: named.rule ?? null,
        until: named.until === null ? null : new Date(named.until).toISOString(),
      });
      this.#keep();
      this.#notifyHold(threadId);
    }
    // Not one after another: the last of twelve went on half an hour after its window reset (2026-12-25).
    await Promise.all(
      freed.map(async (threadId) => {
        const at = this.#deps.isAgents?.(threadId) === true ? this.#turnOf(threadId) : null;
        if (at === null || at <= this.#deps.now()) await this.#release(threadId, "clear");
        else this.#schedule(threadId, at);
      }),
    );
  }

  /** When a freed chat of an agent's goes on: after the person's, one after another. */
  #turnOf(threadId: ThreadId): number {
    const before = Math.max(this.#deps.now(), ...this.#turns.values());
    const at = this.#turns.get(threadId) ?? before + USAGE_AGENTS_APART_MS;
    this.#turns.set(threadId, at);
    return at;
  }

  /** A held chat some condition still holds: the hold names the one expected to last longest, judged again at the first end. */
  #rehold(threadId: ThreadId, hold: UsagePauseHold, holding: readonly RuleHolding[]): void {
    const named = longest(holding);
    if (named === undefined) return;
    const at = earliest(holding);
    if (at !== null) this.#schedule(threadId, at);
    else this.#clearTimer(threadId);
    if (hold.reason === named.reason && hold.rule === named.rule && hold.until === named.until)
      return;
    this.#holds.set(threadId, {
      providerId: hold.providerId,
      until: named.until,
      reason: named.reason,
      ...(named.rule === undefined ? {} : { rule: named.rule }),
      ...(hold.since === undefined ? {} : { since: hold.since }),
    });
    this.#keep();
    this.#notifyHold(threadId);
  }

  /**
   * Resumes the chat, if the rule holds it and it is still paused, and ends its hold; the activity says so. One whose omp
   * does not take it just then stays held and is looked at again in a while: with the hold ended first it stayed paused,
   * and nothing would have continued it.
   */
  async #release(
    threadId: ThreadId,
    reason: string,
    action: "continued" | "continued_now" = "continued",
  ): Promise<void> {
    const hold = this.#holds.get(threadId);
    if (hold === undefined) return;
    if (this.#deps.isPaused(threadId)) {
      this.#releasing.add(threadId);
      const resumed = await this.#deps
        .resume(threadId)
        .catch((failure: unknown) => {
          this.#deps.logger?.warn("usage_pause.resume_failed", {
            threadId,
            error: String(failure),
          });
          return false;
        })
        .finally(() => this.#releasing.delete(threadId));
      this.#deps.logger?.info("usage_pause.resumed", { threadId, reason, resumed });
      if (!resumed) {
        this.#schedule(threadId, this.#deps.now() + USAGE_RESUME_AGAIN_MS);
        return;
      }
    }
    this.#log(threadId, action, hold);
    this.#endHold(threadId, reason);
  }

  #endHold(threadId: ThreadId, reason: string): void {
    this.#turns.delete(threadId);
    if (!this.#holds.delete(threadId)) return;
    this.#clearTimer(threadId);
    this.#deps.logger?.info("usage_pause.hold_ended", { threadId, reason });
    this.#keep();
    this.#notifyHold(threadId);
  }

  /**
   * Judges the chat again at `at`: a condition expected to end then, or a resume due while the server was down. Chats due
   * at the same moment (one window's reset) are judged together, and go on together.
   */
  #schedule(threadId: ThreadId, at: number): void {
    if (this.#closed) return;
    this.#clearTimer(threadId);
    const handle = this.#deps.timer.setTimeout(
      () => {
        this.#timers.delete(threadId);
        const now = this.#deps.now();
        const together = [threadId];
        for (const [id, timer] of this.#timers) if (timer.at <= now) together.push(id);
        for (const id of together) this.#clearTimer(id);
        void this.#queue(() => this.#judge(together));
      },
      Math.max(0, at - this.#deps.now()),
    );
    this.#timers.set(threadId, { handle, at });
  }

  #clearTimer(threadId: ThreadId): void {
    const timer = this.#timers.get(threadId);
    if (timer === undefined) return;
    this.#deps.timer.clearTimeout(timer.handle);
    this.#timers.delete(threadId);
  }

  /** While a rule has hours, every chat is judged each minute, so it pauses as the hours start. */
  #ticking(): void {
    const needed = [...this.#rules.values()].some((rule) => rule.enabled && rule.hours !== null);
    if (!needed || this.#closed) {
      if (this.#tick !== null) this.#deps.timer.clearTimeout(this.#tick);
      this.#tick = null;
      return;
    }
    if (this.#tick !== null) return;
    const now = this.#deps.now();
    this.#tick = this.#deps.timer.setTimeout(
      () => {
        this.#tick = null;
        void this.#queue(() => this.#judge(this.#watchedChats())).then(() => this.#ticking());
      },
      USAGE_RULES_TICK_MS - (now % USAGE_RULES_TICK_MS),
    );
  }

  #queue(work: () => Promise<void>): Promise<void> {
    const next = this.#judging
      .then(work)
      .then(() => {
        for (const listener of [...this.#judged]) listener();
      })
      .catch((failure: unknown) => {
        this.#deps.logger?.warn("usage_pause.failed", { error: String(failure) });
      });
    this.#judging = next;
    return next;
  }

  /** Tells the listeners the chat's hold changed, in its folder: its mark's, or the one the server runs it in. */
  #notifyHold(threadId: ThreadId): void {
    const folder = this.#marks.get(threadId)?.folder ?? this.#deps.folderOf?.(threadId);
    if (folder !== undefined) this.#notify(threadId, folder);
  }

  #notify(
    threadId: ThreadId,
    folder: string,
    percent: number | null = this.#marks.get(threadId)?.percent ?? null,
    hold: UsagePauseHold | null = this.#holds.get(threadId) ?? null,
  ): void {
    for (const listener of [...this.#listeners]) listener(threadId, folder, percent, hold);
  }

  /** Writes the marks, rules, holds and hand resumes after the writes before it, so the file holds the last ones. */
  #keep(): void {
    const kept: UsagePauseKept = {
      marks: new Map(this.#marks),
      holds: new Map(this.#holds),
      rules: [...this.#rules.values()],
      overrides: new Map([...this.#overrides].map(([id, reasons]) => [id, new Map(reasons)])),
      activity: [...this.#activity],
    };
    this.#saving = this.#saving
      .then(() => this.#deps.save(kept))
      .catch((failure: unknown) => {
        this.#deps.logger?.warn("usage_pause.save_failed", { error: String(failure) });
      });
  }
}

/** A kept hold, or undefined when the file's is not one. */
function keptHold(hold: Record<string, unknown>): UsagePauseHold | undefined {
  const { providerId, until, reason, rule, since } = hold;
  if (typeof providerId !== "string" || providerId.length === 0) return undefined;
  if (until !== null && (typeof until !== "number" || !Number.isFinite(until))) return undefined;
  const reasonOk = UsagePauseReason.safeParse(reason);
  return {
    providerId,
    until: until === null ? null : Math.round(until),
    ...(reasonOk.success ? { reason: reasonOk.data } : {}),
    ...(typeof rule === "string" && rule.length > 0 && rule.length <= 64 ? { rule } : {}),
    ...(typeof since === "number" && Number.isInteger(since) && since >= 0 ? { since } : {}),
  };
}

/**
 * The usage pause's file: `{ "version": 2, "marks": { "<thread id>": { "percent": 95, "folder": "…" } }, "holds":
 * { "<thread id>": { "providerId": "anthropic", "until": <epoch ms or null>, "reason": "five_hour", "rule": "…" } },
 * "rules": [<UsageRule>…], "overrides": { "<thread id>": { "<reason>": <epoch ms> } } }`. A version 1 file (marks and
 * holds only, before the rules) is read as one with no rules.
 */
export function usagePauseFile(path: string): Pick<UsagePauseDeps, "load" | "save"> {
  return {
    load: () =>
      readKept(path, EMPTY, (file) => {
        const saved = file as {
          readonly version?: unknown;
          readonly marks?: Record<
            string,
            { readonly percent?: unknown; readonly folder?: unknown }
          >;
          readonly holds?: Record<string, Record<string, unknown>>;
          readonly rules?: unknown;
          readonly overrides?: Record<string, Record<string, unknown>>;
          readonly activity?: unknown;
        };
        if (saved.version !== 1 && saved.version !== 2) return EMPTY;
        const marks = new Map<ThreadId, UsagePauseMark>();
        for (const [threadId, mark] of Object.entries(saved.marks ?? {})) {
          const { percent, folder } = mark;
          if (
            typeof percent !== "number" ||
            !Number.isInteger(percent) ||
            percent < 1 ||
            percent > 100
          )
            continue;
          if (typeof folder !== "string" || folder.length === 0) continue;
          marks.set(threadId as ThreadId, { percent, folder });
        }
        const holds = new Map<ThreadId, UsagePauseHold>();
        for (const [threadId, hold] of Object.entries(saved.holds ?? {})) {
          const kept = keptHold(hold);
          if (kept !== undefined) holds.set(threadId as ThreadId, kept);
        }
        const rules = (Array.isArray(saved.rules) ? saved.rules : []).flatMap((rule: unknown) => {
          const parsed = UsageRule.safeParse(rule);
          return parsed.success ? [parsed.data] : [];
        });
        const overrides = new Map<ThreadId, Map<UsagePauseReason, number>>();
        for (const [threadId, reasons] of Object.entries(saved.overrides ?? {})) {
          const kept = new Map<UsagePauseReason, number>();
          for (const [reason, until] of Object.entries(reasons)) {
            const parsed = UsagePauseReason.safeParse(reason);
            if (parsed.success && typeof until === "number" && Number.isFinite(until))
              kept.set(parsed.data, until);
          }
          if (kept.size > 0) overrides.set(threadId as ThreadId, kept);
        }
        const activity = (Array.isArray(saved.activity) ? saved.activity : []).flatMap(
          (entry: unknown) => {
            const parsed = UsageActivityEntry.safeParse(entry);
            return parsed.success ? [parsed.data] : [];
          },
        );
        return { marks, holds, rules, overrides, activity };
      }),
    save: async (kept) => {
      await writeKept(path, {
        version: 2,
        marks: Object.fromEntries(kept.marks),
        holds: Object.fromEntries(kept.holds),
        rules: kept.rules,
        overrides: Object.fromEntries(
          [...kept.overrides].map(([id, reasons]) => [id, Object.fromEntries(reasons)]),
        ),
        activity: kept.activity,
      });
    },
  };
}

/**
 * The chats' budgets and who each rule pauses (#14), in a file of their own: `{ "version": 1, "budgets": { "<thread>":
 * { "percent", "folder" } }, "scopes": { "<rule>": { "everyChat", "provider" } } }`. Kept apart from the pause's file,
 * so a server from before them reads its own file as it always did.
 */
export function usagePauseExtrasFile(
  path: string,
): Pick<UsagePauseDeps, "loadExtras" | "saveExtras"> {
  return {
    loadExtras: () =>
      readKept(path, NO_EXTRAS, (file) => {
        const saved = file as {
          readonly version?: unknown;
          readonly budgets?: Record<
            string,
            { readonly percent?: unknown; readonly folder?: unknown }
          >;
          readonly scopes?: Record<string, unknown>;
        };
        if (saved.version !== 1) return NO_EXTRAS;
        const budgets = new Map<ThreadId, UsageBudget>();
        for (const [threadId, { percent, folder }] of Object.entries(saved.budgets ?? {})) {
          if (
            typeof percent !== "number" ||
            !Number.isInteger(percent) ||
            percent < 1 ||
            percent > 100
          )
            continue;
          if (typeof folder !== "string" || folder.length === 0) continue;
          budgets.set(threadId as ThreadId, { percent, folder });
        }
        const scopes = new Map<string, UsageRuleScope>();
        for (const [id, scope] of Object.entries(saved.scopes ?? {})) {
          const parsed = UsageRuleScope.safeParse(scope);
          if (parsed.success) scopes.set(id, parsed.data);
        }
        return { budgets, scopes };
      }),
    saveExtras: async ({ budgets, scopes }) => {
      await writeKept(path, {
        version: 1,
        budgets: Object.fromEntries(budgets),
        scopes: Object.fromEntries(scopes),
      });
    },
  };
}
