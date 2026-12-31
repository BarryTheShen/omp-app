/**
 * The dashboard's usage control (#14, #15) in words and readings: the pace, the rules, the held chats and what
 * the rules did. Shared by the web dashboard and the iPhone app's: no DOM, React's hooks only.
 */
import type { AppClient } from "@omp-app/client";
import {
  ChatSessionPort,
  type RunningChat,
  type ThreadId,
  USAGE_BUDGET_HOLD_RULE,
  type UsageActivityEntry,
  UsageActivityResult,
  UsageLimitStore,
  UsagePaceResult,
  type UsagePauseHold,
  type UsagePauseReason,
  UsageQueueResult,
  type UsageRule,
  type UsageRuleScope,
  UsageRulesResult,
} from "@omp-app/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { afterOutage, keepReading } from "../follow";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { problemWords } from "./problems";

/** Each part as this device saw it last: shown at once, after a reload or a launch too, while it is read again. */
const keptRules = lastSeen<UsageRulesResult>("usage-rules", checkedBy(UsageRulesResult));
const keptHeld = lastSeen<UsageQueueResult>("usage-queue", checkedBy(UsageQueueResult));
const keptActivity = lastSeen<UsageActivityResult>(
  "usage-activity",
  checkedBy(UsageActivityResult),
);
const keptPace = lastSeen<UsagePaceResult>("usage-pace", checkedBy(UsagePaceResult));

export const RULES_LATER = "Rules come with the next server update.";
const HELD_LATER = "The held chats come with the next server update.";
export const ACTIVITY_LATER = "The activity comes with the next server update.";
export const PACE_LATER = "The pace comes with the next server update.";

/** Who a rule pauses when no scope is set: the chats it lists, on any provider (#14). */
export const LISTED_CHATS: UsageRuleScope = { everyChat: false, provider: null };
/** The provider choice that keeps a rule to no provider. */
export const ANY_PROVIDER = "*";

/** Who a rule pauses, in words (#14): "Every chat on anthropic", "2 chats". */
export function scopeWords(rule: UsageRule, scope: UsageRuleScope): string {
  const on = scope.provider === null ? "" : ` on ${scope.provider}`;
  if (scope.everyChat) return `Every chat${on}`;
  return `${rule.chats.length === 1 ? "1 chat" : `${rule.chats.length} chats`}${on}`;
}

const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const dayTime = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** A moment as a clock time, with its day when it is more than a day away. */
export function whenWords(at: number, now: number): string {
  return Math.abs(at - now) < 24 * 3_600_000 ? time.format(at) : dayTime.format(at);
}

/** How often the pace, the rules and the held chats are read again while the page is open. */
export const READ_EVERY_MS = 30_000;

/** A window's pace in words: "4.2% an hour: full at 14:05", or why there is none yet. */
export function paceWords(window: UsagePaceResult["windows"][number], now: number): string {
  const fullAt = window.fullAt === null ? null : Date.parse(window.fullAt);
  return window.perHour === null
    ? "not enough readings in the last hour for a pace yet"
    : `${window.perHour.toFixed(1)}% an hour${
        fullAt !== null && Number.isFinite(fullAt)
          ? `: full at ${whenWords(fullAt, now)}`
          : window.atReset !== null
            ? `: about ${Math.round(window.atReset)}% at its reset`
            : ""
      }`;
}

/** Each window's pace from the server's readings of the last hour, read again with every usage read and after an outage. */
export function usePace(client: AppClient): {
  readonly pace: UsagePaceResult | null;
  readonly problem: string | null;
} {
  const [pace, showPace] = useLastSeen(keptPace);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const read = (): void => {
      client
        .port(UsageLimitStore)
        .pace({})
        .then((found) => {
          if (!alive) return;
          showPace(found);
          setProblem(null);
        })
        .catch(
          (failure: unknown) =>
            alive && setProblem(problemWords(failure, PACE_LATER, "read the pace")),
        );
    };
    const stop = keepReading(client, UsageLimitStore, read);
    return () => {
      alive = false;
      stop();
    };
  }, [client, showPace]);
  useWaitProbe(client, "dashboard: pace", pace === null && problem === null, "dashboard");
  return { pace, problem };
}

/** A rule's conditions in words: "5-hour window at 85% · 08:00 to 23:00". */
export function conditionWords(rule: UsageRule): string {
  const parts: string[] = [];
  if (rule.fiveHourAt !== null) parts.push(`5-hour window at ${rule.fiveHourAt}%`);
  if (rule.weeklyAt !== null) parts.push(`weekly window at ${rule.weeklyAt}%`);
  if (rule.paceAt !== null) parts.push(`pace past ${rule.paceAt}% at the reset`);
  if (rule.hours !== null) parts.push(`${rule.hours.from} to ${rule.hours.to}`);
  if (rule.accounts === "together" && (rule.fiveHourAt !== null || rule.weeklyAt !== null))
    parts.push("accounts together");
  return parts.join(" · ");
}

/** Why a held chat waits, in words: what holds it, and until when. */
export function holdWords(hold: UsagePauseHold, rules: readonly UsageRule[], now: number): string {
  const rule = rules.find((each) => each.id === hold.rule);
  const until = hold.until === null ? "" : ` until ${whenWords(hold.until, now)}`;
  const by =
    hold.rule === USAGE_BUDGET_HOLD_RULE
      ? "Its own budget"
      : rule === undefined
        ? "Its own limit"
        : rule.name;
  switch (hold.reason ?? "five_hour") {
    case "five_hour":
      return `${by}: the 5-hour window is at its limit${until}`;
    case "weekly":
      return `${by}: the weekly window is at its limit${until}`;
    case "pace":
      return `${by}: the 5-hour window would pass its line before the reset${until}`;
    case "hours":
      return `${by}: inside its hours${until}`;
  }
}

/** How long a provider keeps a chat's prompt cache by default (Anthropic's 5 minutes); paused longer, it is written again. */
const CACHE_WARM_MS = 5 * 60_000;

/** Whether a held chat's prompt cache is likely still warm, from when its hold began. */
export function cacheWords(since: number, now: number): string {
  if (now - since >= CACHE_WARM_MS)
    return `Paused at ${whenWords(since, now)}: its prompt cache has likely expired, so continuing writes it again once.`;
  const minutes = Math.floor((now - since) / 60_000);
  return minutes < 1
    ? "Paused just now: its prompt cache is likely still warm."
    : `Paused ${minutes} min ago: its prompt cache is likely still warm.`;
}

/** A chat's name: as the running chats list has it, else its first characters. */
export function chatName(id: ThreadId, running: readonly RunningChat[]): string {
  const chat = running.find((each) => each.threadId === id);
  if (chat?.title !== null && chat?.title !== undefined) return chat.title;
  return chat === undefined ? `A chat not running (${id.slice(0, 8)})` : "New chat";
}

export const NEW_RULE: Omit<UsageRule, "id"> = {
  name: "Day hours",
  chats: [],
  fiveHourAt: 85,
  weeklyAt: null,
  paceAt: null,
  hours: { from: "08:00", to: "23:00" },
  enabled: true,
};

/** A whole percent from 1 to 100 as typed, or null. */
export function percentOf(text: string): number | null {
  const value = Number(text.trim());
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : null;
}

/** What the pause did, as the activity says it. */
export const ACTIVITY_WORDS: Record<UsageActivityEntry["action"], string> = {
  paused: "Paused",
  continued: "Continued",
  // Only in activity from when chats continued one at a time.
  held_again: "Held again before its turn",
  resumed_by_hand: "Resumed by hand",
  continued_now: "Continued now, by you",
  skipped: "Skipped, left paused for you",
};

/** The condition that held a chat, in a few words. */
export const REASON_WORDS: Record<UsagePauseReason, string> = {
  five_hour: "the 5-hour window at its limit",
  weekly: "the weekly window at its limit",
  pace: "the 5-hour window heading past its line",
  hours: "inside its hours",
};

/** How many of the newest things the activity shows before Show all. */
export const ACTIVITY_SHOWN = 20;

/**
 * Continue now and Skip on the held chats: `pressed` says which a chat got, from the press until the list read after it
 * is here. On a far line that is two answers away, and the press looked missed. A list read for another reason before the
 * press is answered says nothing of it.
 */
export function useHeldPresses(
  client: AppClient,
  held: UsageQueueResult | null,
  reload: () => void,
): {
  readonly pressed: (chat: ThreadId) => HeldPress | undefined;
  readonly press: (chat: ThreadId, as: HeldPress) => void;
  readonly failure: string | null;
} {
  const [presses, setPresses] = useState<
    readonly {
      readonly on: ThreadId;
      readonly as: HeldPress;
      /** The list shown as it was answered; undefined until then. */
      readonly over: UsageQueueResult | null | undefined;
    }[]
  >([]);
  const shown = useRef(held);
  shown.current = held;
  const stands = ({ over }: { readonly over: UsageQueueResult | null | undefined }): boolean =>
    over === undefined || over === held;
  const [failure, setFailure] = useState<string | null>(null);
  return {
    failure,
    pressed: (chat) => presses.find((each) => each.on === chat && stands(each))?.as,
    press: (chat, as) => {
      const mine = { on: chat, as, over: undefined };
      setFailure(null);
      setPresses((now) => [...now.filter(stands), mine]);
      client
        .port(ChatSessionPort)
        [as]({ threadId: chat })
        .then(
          () => {
            const { current } = shown;
            setPresses((now) =>
              now.map((each) => (each === mine ? { ...mine, over: current } : each)),
            );
            reload();
          },
          (caught: unknown) => {
            setPresses((now) => now.filter((each) => each !== mine));
            setFailure(problemWords(caught, HELD_LATER, "change that"));
          },
        );
    },
  };
}
type HeldPress = "continueHeld" | "skipHeld";

/**
 * The rules, the held chats and the activity, read together, again every 30 seconds and whenever a chat is paused or goes
 * on, which is what the rules do. With many chats at work, one or another begins or ends a turn every few seconds: read at
 * each of those, on a far line the next one came before the answers, which were then not taken.
 */
export function useUsageControl(client: AppClient, running: readonly RunningChat[]) {
  const [rules, showRules] = useLastSeen(keptRules);
  const [held, showHeld] = useLastSeen(keptHeld);
  const [activity, showActivity] = useLastSeen(keptActivity);
  const [rulesProblem, setRulesProblem] = useState<string | null>(null);
  const [heldProblem, setHeldProblem] = useState<string | null>(null);
  const [activityProblem, setActivityProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((value) => value + 1), []);
  const paused = running
    .filter(({ state }) => state === "paused")
    .map(({ threadId }) => threadId)
    .sort()
    .join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round, or a chat paused or gone on, reads again
  useEffect(() => {
    let alive = true;
    const session = client.port(ChatSessionPort);
    session
      .usageRules({})
      .then((found) => {
        if (!alive) return;
        showRules(found);
        setRulesProblem(null);
      })
      .catch(
        (failure: unknown) =>
          alive && setRulesProblem(problemWords(failure, RULES_LATER, "read the rules")),
      );
    session
      .usageQueue({})
      .then((found) => {
        if (!alive) return;
        showHeld(found);
        setHeldProblem(null);
      })
      .catch(
        (failure: unknown) =>
          alive && setHeldProblem(problemWords(failure, HELD_LATER, "read the held chats")),
      );
    session
      .usageActivity({})
      .then((found) => {
        if (!alive) return;
        showActivity(found);
        setActivityProblem(null);
      })
      .catch(
        (failure: unknown) =>
          alive && setActivityProblem(problemWords(failure, ACTIVITY_LATER, "read the activity")),
      );
    const timer = setTimeout(reload, READ_EVERY_MS);
    // What the line took along is read at once when it is back.
    const stopOutages = afterOutage(client, reload);
    return () => {
      alive = false;
      stopOutages();
      clearTimeout(timer);
    };
  }, [client, round, paused, reload, showRules, showHeld, showActivity]);
  const waits = (value: unknown, problem: string | null) => value === null && problem === null;
  useWaitProbe(client, "dashboard: usage rules", waits(rules, rulesProblem), "dashboard");
  useWaitProbe(client, "dashboard: usage queue", waits(held, heldProblem), "dashboard");
  useWaitProbe(client, "dashboard: usage activity", waits(activity, activityProblem), "dashboard");
  return { rules, held, activity, rulesProblem, heldProblem, activityProblem, reload };
}
