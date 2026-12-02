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
  type UsageHistoryResult,
  UsageLimitStore,
  type UsageSharesResult,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { follow } from "../follow";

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
  const [shares, setShares] = useState<UsageSharesResult | null>(null);
  useEffect(() => {
    let alive = true;
    const read = (): void => {
      client
        .port(ChatSessionPort)
        .usageShares({})
        .then(
          (found) => alive && setShares(found),
          () => undefined,
        );
    };
    read();
    const stop = follow(client.subscribe(UsageLimitStore, "changed"), read);
    return () => {
      alive = false;
      stop();
    };
  }, [client]);
  return shares;
}

/** Each window's readings over the day, read once and again at each fresh reading of the limits. */
export function useHistory(client: AppClient): UsageHistoryResult | null {
  const [history, setHistory] = useState<UsageHistoryResult | null>(null);
  useEffect(() => {
    let alive = true;
    const read = (): void => {
      client
        .port(UsageLimitStore)
        .history({})
        .then(
          (found) => alive && setHistory(found),
          () => undefined,
        );
    };
    read();
    const stop = follow(client.subscribe(UsageLimitStore, "changed"), read);
    return () => {
      alive = false;
      stop();
    };
  }, [client]);
  return history;
}
