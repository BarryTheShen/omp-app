/**
 * "Pause this chat at" of the Usage page: off, at a percent of its provider's 5-hour window (the chat's mark, #2781
 * part 3), or at a percent of its own share of it (its budget, #14). The server keeps both, so each device shows the
 * same. No DOM: the web app and the iPhone app each draw it.
 */
import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  USAGE_PAUSE_DEFAULT_PERCENT,
  type UsageBudgetsResult,
  type UsagePauseHold,
  type UsageSharesResult,
} from "@omp-app/contracts";
import { useState, useSyncExternalStore } from "react";
import { budgetHold, holdLimitWords, holdResumeWords } from "../../chat/usagePause";
import { percentOf } from "../../dashboard/usageControl";
import { partWords, spendWords } from "./usage-words";
import { useBudget } from "./useBudget";

export type PauseAt = "off" | "limit" | "share";

export const PAUSE_AT: readonly { readonly value: PauseAt; readonly label: string }[] = [
  { value: "off", label: "Off" },
  { value: "limit", label: "Limit" },
  { value: "share", label: "Chat share" },
];

/** A chat as the browser's controller and the phone's both have it. */
export interface PausedChat {
  readonly threadId: string | null;
  readonly store: {
    readonly subscribe: (listener: () => void) => () => void;
    getSnapshot(): {
      readonly usagePause: {
        readonly percent: number | null;
        readonly hold: UsagePauseHold | null;
      } | null;
      readonly model: { readonly provider: string } | null;
    };
  };
  usageShares(): Promise<UsageSharesResult>;
  usageBudgets(): Promise<UsageBudgetsResult>;
  setUsagePause(percent: number | null): Promise<void>;
  setUsageBudget(percent: number | null): Promise<void>;
}

/**
 * Writes the choice: the new limit first, then the other one goes, so that the chat is never without the one it had
 * before the one it gets is kept.
 */
export async function writePauseAt(
  chat: Pick<PausedChat, "setUsagePause" | "setUsageBudget">,
  to: PauseAt,
  percent: number,
  now: { readonly mark: number | null; readonly budget: number | null },
  onBudget: (percent: number | null) => void,
): Promise<void> {
  const budget = async (next: number | null): Promise<void> => {
    await chat.setUsageBudget(next);
    onBudget(next);
  };
  if (to === "limit") await chat.setUsagePause(percent);
  if (to === "share") await budget(percent);
  if (to !== "limit" && now.mark !== null) await chat.setUsagePause(null);
  if (to !== "share" && now.budget !== null) await budget(null);
}

const DEFAULTS = {
  off: USAGE_PAUSE_DEFAULT_PERCENT,
  limit: USAGE_PAUSE_DEFAULT_PERCENT,
  share: 40,
};
const WRONG = "Enter a whole number from 1 to 100.";

export function usePauseAt(client: AppClient, chat: PausedChat) {
  const usagePause = useSyncExternalStore(
    chat.store.subscribe,
    () => chat.store.getSnapshot().usagePause,
  );
  const provider = useSyncExternalStore(
    chat.store.subscribe,
    () => chat.store.getSnapshot().model?.provider ?? null,
  );
  const saved = useSyncExternalStore(chat.store.subscribe, () => chat.threadId !== null);
  const { shares, budget, setBudget, unread } = useBudget(client, chat);
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // A chat that a usage rule holds without a mark has a hold and no percent (#2836).
  const mark = usagePause?.percent ?? null;
  const own = budget ?? null;
  const at: PauseAt = mark !== null ? "limit" : own !== null ? "share" : "off";
  const percent = (at === "share" ? own : mark) ?? DEFAULTS[at];

  const write = (to: PauseAt, next: number): void => {
    setBusy(true);
    setProblem(null);
    void writePauseAt(chat, to, next, { mark, budget: own }, setBudget)
      .then(
        () => setDraft(null),
        (failure: unknown) =>
          setProblem(
            `Could not save the limit. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
          ),
      )
      .finally(() => setBusy(false));
  };

  const hold = usagePause?.hold ?? null;
  const window =
    provider === null ? undefined : shares?.providers.find((each) => each.providerId === provider);
  const part = window?.chats.find((each) => each.threadId === chat.threadId);
  return {
    at,
    ready: saved && budget !== undefined && !busy,
    /** The percent as it stands in the field. */
    shown: draft ?? String(percent),
    wrong: problem !== null && draft !== null,
    type: (text: string): void => {
      setDraft(text);
      setProblem(null);
    },
    choose: (to: PauseAt): void => {
      if (to !== at) write(to, DEFAULTS[to]);
    },
    /** A typed percent counts once the field is left or Enter is pressed. */
    commit: (): void => {
      if (draft === null) return;
      const next = percentOf(draft);
      if (next === null) setProblem(WRONG);
      else if (next === percent) setDraft(null);
      else write(at, next);
    },
    /** What the chat used of the window so far, an estimate. */
    used:
      !saved || provider === null || shares === null
        ? null
        : window === undefined
          ? `No data for ${provider}'s 5-hour window yet.`
          : part === undefined
            ? `No share of ${provider}'s 5-hour window is counted for this chat yet.`
            : `This chat used about ${partWords(part.share)} of ${provider}'s 5-hour window (${spendWords(part.cost)}).`,
    note: !saved
      ? "Send a message before you set a limit for this chat."
      : mark !== null && own !== null
        ? `This chat also pauses at its own share of ${own}%. Another choice replaces both.`
        : at === "off"
          ? null
          : "The chat resumes when the window resets.",
    /** Why the chat is paused now, when a limit or a rule holds it. */
    held:
      hold === null
        ? null
        : `Paused ${
            budgetHold(hold) && own !== null
              ? `at its own share of ${own}%`
              : holdLimitWords(mark, hold)
          } · ${holdResumeWords(mark, hold)}`,
    problem: problem ?? unread,
  };
}
