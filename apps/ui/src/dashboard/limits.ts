/**
 * Your accounts' usage windows as omp reads them, or another program that chats run on, for the Usage panel and the
 * dashboards, the web's and the iPhone app's: no DOM, React's hooks only.
 */
import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  HarnessLimits,
  type RunningChat,
  type ThreadId,
  type UsageLimitProvider,
  UsageLimitStore,
  UsageLimitsResult,
} from "@omp-app/contracts";
import { useEffect, useMemo, useState } from "react";
import { follow } from "../follow";
import { checkedBy, lastSeen, lastSeenOf, useLastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { failureText } from "./problems";

/**
 * How often the "resets in" words move on, and the limits are asked for again while someone looks: by itself the server
 * reads them every 5 minutes, every minute near a limit, and sends each read (`changed`, #2781).
 */
const CLOCK_EVERY_MS = 60_000;

/**
 * A reading older than this is said to be old: the server reads twice in that time, so the line was gone. The panel said
 * 84 % for minutes after a computer was back, an hour after that was so (Dec 26).
 */
const OLD_AFTER_MS = 10 * 60_000;

/** When an old reading was taken; null for one that tells how things are now. */
export function oldReadingAt(result: UsageLimitsResult | null, now: Date): Date | null {
  if (result?.state !== "ready") return null;
  const at = new Date(result.fetchedAt);
  return now.getTime() - at.getTime() > OLD_AFTER_MS ? at : null;
}

/** Whether the page is behind another one; an app without pages runs its timers in front only. */
const behind = (): boolean => typeof document !== "undefined" && document.hidden;

/**
 * The accounts as this device saw them last: shown at once, after a reload or a launch too, with the time they were read.
 * The phone kept none, and its Usage tab said "Reading…" for 3.8 s on a usual open, up to 67 s (2026-12-22).
 */
const kept = lastSeen<UsageLimitsResult>("accounts", checkedBy(UsageLimitsResult));
/** The same of each other program's, by its id. */
const keptOf = lastSeenOf<UsageLimitsResult>("accounts", 4, checkedBy(UsageLimitsResult));
const keptOthers = lastSeen<HarnessLimits[]>("accounts-others", checkedBy(HarnessLimits.array()));

/** Where the limits are read and followed: omp's, or those another program's chats spend. */
function sourceOf(client: AppClient, harness: string | undefined) {
  const port = client.port(UsageLimitStore);
  if (harness === undefined)
    return {
      read: (): Promise<UsageLimitsResult> => port.read({}),
      heard: (listener: (found: UsageLimitsResult) => void) =>
        follow(client.subscribe(UsageLimitStore, "changed"), listener),
    };
  return {
    read: async (): Promise<UsageLimitsResult> => {
      const { harnesses } = await port.others({});
      const found = harnesses.find((each) => each.harness === harness);
      if (found === undefined) throw new Error("the server does not read them");
      return found.result;
    },
    heard: (listener: (found: UsageLimitsResult) => void) =>
      follow(client.subscribe(UsageLimitStore, "otherChanged"), (other) => {
        if (other.harness === harness) listener(other.result);
      }),
  };
}

/**
 * Hears each fresh reading that may move the windows a chat of `harness` spends: where that is signed in to the account omp
 * is, omp's reading moves them.
 */
export function onFreshLimits(
  client: AppClient,
  harness: string | undefined,
  listener: () => void,
): () => void {
  const stops = [
    sourceOf(client, undefined).heard(listener),
    ...(harness === undefined ? [] : [sourceOf(client, harness).heard(listener)]),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

/** The accounts of another program that chats run on, but for those that are omp's too. */
export interface OtherAccounts {
  readonly harness: string;
  /** As the program is called. */
  readonly name: string;
  readonly providers: readonly UsageLimitProvider[];
}

/**
 * The running chats that spend `provider`'s windows as `harness` reads them, omp's when left out: a chat of a program that
 * is signed in to omp's account there counts with omp's. `models`: each chat's model, by `useModels`.
 */
export function spendersOf(
  running: readonly RunningChat[],
  models: ReadonlyMap<ThreadId, { readonly provider: string }>,
  others: readonly OtherAccounts[],
  provider: string,
  harness?: string,
): readonly RunningChat[] {
  return running.filter((chat) => {
    if (models.get(chat.threadId)?.provider !== provider) return false;
    const own = others.find((each) => each.harness === chat.harness);
    const spends = own?.providers.some(({ providerId }) => providerId === provider) === true;
    return (spends ? chat.harness : undefined) === harness;
  });
}

/** They are shown beside omp's; none where the server names no program that reads its own. */
export function useOtherAccounts(client: AppClient): readonly OtherAccounts[] {
  const [others, show] = useLastSeen(keptOthers);
  const reads = client.harnesses.some(
    ({ id, features }) => id !== "omp" && features?.includes("limits") === true,
  );
  useEffect(() => {
    if (!reads) return;
    const ask = (): void => {
      client
        .port(UsageLimitStore)
        .others({})
        .then(
          ({ harnesses }) => show(harnesses),
          () => undefined,
        );
    };
    ask();
    const stops = [
      follow(client.subscribe(UsageLimitStore, "otherChanged"), ask),
      client.onNewLink(ask),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [client, show, reads]);
  return useMemo(
    () =>
      (reads ? (others ?? []) : []).flatMap(({ harness, result, ompsToo }) => {
        if (result.state !== "ready") return [];
        const providers = result.providers.filter(
          ({ providerId }) => !ompsToo.includes(providerId),
        );
        const name = client.harnesses.find(({ id }) => id === harness)?.name ?? harness;
        return providers.length === 0 ? [] : [{ harness, name, providers }];
      }),
    [client, others, reads],
  );
}

/**
 * The accounts' windows, and each fresh reading the server sends, for a part of `screen`: omp's, or those that the chats of
 * `harness` spend.
 */
export function useLimits(
  client: AppClient,
  screen: "usage" | "dashboard",
  harness?: string,
): {
  readonly result: UsageLimitsResult | null;
  readonly problem: string | null;
  readonly now: Date;
} {
  const place = useMemo(() => (harness === undefined ? kept : keptOf(harness)), [harness]);
  const [result, show] = useLastSeen(place);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let alive = true;
    const source = sourceOf(client, harness);
    const read = (found: UsageLimitsResult): void => {
      show(found);
      if (!alive) return;
      setProblem(null);
      setNow(new Date());
    };
    const ask = (): void => {
      source
        .read()
        .then(read)
        .catch(
          (failure: unknown) =>
            alive &&
            setProblem(`Could not load your accounts' usage. ${asSentence(failureText(failure))}`),
        );
    };
    const stop = source.heard(read);
    // At once on a new link, before the chats and the lists ask for theirs: it is small, and someone looks at it.
    const stopLinks = client.onNewLink(ask);
    ask();
    const timer = setInterval(() => {
      setNow(new Date());
      if (!behind()) ask();
    }, CLOCK_EVERY_MS);
    return () => {
      alive = false;
      stop();
      stopLinks();
      clearInterval(timer);
    };
  }, [client, harness, show]);
  useWaitProbe(client, `${screen}: your accounts`, result === null && problem === null, screen);
  return { result, problem, now };
}
