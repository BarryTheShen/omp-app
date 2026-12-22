/**
 * What the dashboard reads about the running chats' use (#14, #15): each chat's model, each provider's window split
 * among the chats, and each window's readings over the day. Shared by the web dashboard and the iPhone app's: no DOM,
 * React's hooks only.
 */
import type { AppClient } from "@omp-app/client";
import {
  ChatSessionPort,
  type RunningChat,
  type ThreadId,
  UsageHistoryResult,
  UsageLimitStore,
  UsageSharesResult,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { follow } from "../follow";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";

/** Each part as this device saw it last: shown at once, after a reload or a launch too, while it is read again. */
const keptShares = lastSeen<UsageSharesResult>("usage-shares", checkedBy(UsageSharesResult));
const keptHistory = lastSeen<UsageHistoryResult>("usage-history", checkedBy(UsageHistoryResult));

/** Each running chat's model, read again as the running chats change. */
export function useModels(
  client: AppClient,
  running: readonly RunningChat[],
): ReadonlyMap<ThreadId, { readonly name: string; readonly provider: string }> {
  const [models, setModels] = useState<
    ReadonlyMap<ThreadId, { readonly name: string; readonly provider: string }>
  >(new Map());
  const ids = running.map((chat) => chat.threadId).join(" ");
  useEffect(() => {
    if (ids === "") return;
    let alive = true;
    client
      .port(ChatSessionPort)
      .runningModels({})
      .then(
        (read) =>
          alive &&
          setModels(
            new Map(
              read.chats.map((chat) => [
                chat.threadId,
                { name: chat.name, provider: chat.provider },
              ]),
            ),
          ),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client, ids]);
  return models;
}

/** Each provider's 5-hour window split among the chats, read again at each fresh reading of the limits. */
export function useShares(client: AppClient): UsageSharesResult | null {
  const [shares, show] = useLastSeen(keptShares);
  useEffect(() => {
    const read = (): void => {
      client
        .port(ChatSessionPort)
        .usageShares({})
        .then(show, () => undefined);
    };
    read();
    return follow(client.subscribe(UsageLimitStore, "changed"), read);
  }, [client, show]);
  useWaitProbe(client, "dashboard: chat parts", shares === null, "dashboard");
  return shares;
}

/** Each window's readings over the day, read once and again at each fresh reading of the limits. */
export function useHistory(client: AppClient): UsageHistoryResult | null {
  const [history, show] = useLastSeen(keptHistory);
  useEffect(() => {
    const read = (): void => {
      client
        .port(UsageLimitStore)
        .history({})
        .then(show, () => undefined);
    };
    read();
    return follow(client.subscribe(UsageLimitStore, "changed"), read);
  }, [client, show]);
  useWaitProbe(client, "dashboard: windows over the day", history === null, "dashboard");
  return history;
}
