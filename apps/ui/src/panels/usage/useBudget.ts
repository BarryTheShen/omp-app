import type { AppClient } from "@omp-app/client";
import type { UsageBudgetsResult, UsageSharesResult } from "@omp-app/contracts";
import { useEffect, useRef, useState } from "react";
import { onFreshLimits } from "../../dashboard/limits";
import { afterOutage } from "../../follow";
import { ownLastSeen } from "../../lastSeen";

/** A chat as the browser's controller and the phone's both ask it. */
interface Chat {
  readonly threadId: string | null;
  /** The program it runs on; undefined for omp. */
  readonly harness?: string | undefined;
  usageShares(): Promise<UsageSharesResult>;
  usageBudgets(): Promise<UsageBudgetsResult>;
}

const lastShares = ownLastSeen<UsageSharesResult>("usage-shares");
const lastBudgets = ownLastSeen<UsageBudgetsResult>("usage-budgets");

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * What each chat used of its provider's window, and the budget this chat was given: as this device read them last at
 * once, then as the server has them, with each new reading of the limits. A budget that could not be read is asked for
 * again with the next one: its switch was off for as long as the panel stood open.
 */
export function useBudget(client: AppClient, chat: Chat) {
  const [shares, setShares] = useState(() => lastShares.get() ?? null);
  const [budgets, setBudgets] = useState(() => lastBudgets.get() ?? null);
  /** Why either was not read; the next read that succeeds takes its own away. */
  const [unread, setUnread] = useState<{
    readonly shares?: string | undefined;
    readonly budgets?: string | undefined;
  }>({});
  /** How often a budget was set here: an answer asked for before the last time is of the one before. */
  const sets = useRef(0);
  useEffect(() => {
    let alive = true;
    const read = (): void => {
      const asked = sets.current;
      chat.usageShares().then(
        (found) => {
          if (!alive) return;
          lastShares.set(found);
          setShares(found);
          setUnread(({ budgets }) => ({ budgets }));
        },
        (failure: unknown) => alive && setUnread((now) => ({ ...now, shares: words(failure) })),
      );
      chat.usageBudgets().then(
        (found) => {
          if (!alive || asked !== sets.current) return;
          lastBudgets.set(found);
          setBudgets(found);
          setUnread(({ shares }) => ({ shares }));
        },
        (failure: unknown) => alive && setUnread((now) => ({ ...now, budgets: words(failure) })),
      );
    };
    read();
    const stops = [onFreshLimits(client, chat.harness, read), afterOutage(client, read)];
    return () => {
      alive = false;
      for (const stop of stops) stop();
    };
  }, [client, chat]);
  return {
    shares,
    /** The chat's budget in percent, null for none; undefined until read. */
    budget:
      budgets === null
        ? undefined
        : (budgets.budgets.find((each) => each.threadId === chat.threadId)?.percent ?? null),
    unread: unread.budgets ?? unread.shares ?? null,
    /** After the server took it. */
    setBudget: (percent: number | null): void => {
      const others = (budgets?.budgets ?? []).filter((each) => each.threadId !== chat.threadId);
      const next = {
        budgets:
          percent === null || chat.threadId === null
            ? others
            : [...others, { threadId: chat.threadId, percent }],
      } as UsageBudgetsResult;
      sets.current += 1;
      lastBudgets.set(next);
      setBudgets(next);
    },
  };
}
