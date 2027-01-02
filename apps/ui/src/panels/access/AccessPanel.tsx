import type { AppClient } from "@omp-app/client";
import {
  type AccessActivity,
  type AccessAsk,
  type AccessMachine,
  type AccessWork,
  AppFailure,
  DeviceAccessPort,
  type FolderPath,
  type ThreadId,
} from "@omp-app/contracts";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { afterOutage } from "../../follow";
import { useLastSeen } from "../../lastSeen";
import { useWaitProbe } from "../../perf/waits";
import { useGone } from "../../useAtPress";
import { JobCard, RequestSummary } from "./cards";
import { MachineHead } from "./MachineHead";
import { keptMachines, oneRowPerRun, useWhatRan } from "./machines";
import { ThisComputer } from "./ThisComputer";
import { lastConnected } from "./time";
import { useThisComputer } from "./useThisComputer";
import { type OpenChat, type WhatRan, whatRan } from "./WhatRan";
import { useAccessWork, useLastRuns } from "./work";

const failureText = (failure: unknown): string =>
  failure instanceof AppFailure
    ? failure.appError.message
    : failure instanceof Error
      ? failure.message
      : String(failure);

/** A server without agent access (an older one, or one where it is not switched on) refuses its port as unknown. */
const isOff = (failure: unknown): boolean =>
  failure instanceof AppFailure &&
  (failure.appError.code === "not_found" || failure.appError.code === "invalid_args");

/** The most recent things that ran, as the panel keeps them while open. */
const FEED_KEPT = 200;

/**
 * Agent access (#20): the computers agents may reach through the app, as each computer says it: what chats ask for
 * there, the jobs that run, and what ran. Any page may deny, end and turn off; access is allowed on the computer itself
 * with its owner's password, or on a phone that was added there. Command lines, results and times only: what a session's
 * terminal shows stays on the computer.
 */
export function AccessPanel({
  client,
  folder,
  current,
  openChat,
}: {
  readonly client: AppClient;
  /** The folder whose recent chats this computer's section offers to give access. */
  readonly folder: FolderPath;
  /** The chat open beside the panel. */
  readonly current: ThreadId | null;
  readonly openChat?: OpenChat;
}): ReactNode {
  const [listed, setListed] = useLastSeen(keptMachines);
  // A computer removed is gone from the press on.
  const { gone, away } = useGone<string>();
  const machines = useMemo(
    () => listed?.machines.filter((machine) => !gone.has(machine.id)) ?? null,
    [listed, gone],
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<{ readonly text: string; readonly failed: boolean } | null>(
    null,
  );
  const [feed, setFeed] = useState<readonly AccessActivity[]>([]);
  const {
    open: opened,
    history,
    toggle,
  } = useWhatRan(client, (failure) => setSaid({ text: failureText(failure), failed: true }));
  /** The computer whose Remove was clicked once: a second click forgets it. */
  const [removing, setRemoving] = useState<string | null>(null);
  const { work, take } = useAccessWork(client);
  const working = useMemo(
    () => machines?.filter(({ id }) => work.jobs.some(({ machineId }) => machineId === id)) ?? [],
    [machines, work],
  );
  const runs = useLastRuns(client, working, feed);

  const read = useCallback(async () => {
    try {
      setListed(await client.port(DeviceAccessPort).list({}));
      setProblem(null);
    } catch (failure) {
      setProblem(
        isOff(failure)
          ? "Agent access is not enabled on this server."
          : `The computers could not be listed: ${failureText(failure)}`,
      );
    }
  }, [client, setListed]);
  useWaitProbe(client, "agent access", machines === null && problem === null, "access");
  const [, setMinutes] = useState(0);

  useEffect(() => {
    void read();
    let live = true;
    const stops = [afterOutage(client, () => void read())];
    const keep = (stop: () => void) => {
      if (live) stops.push(stop);
      else stop();
    };
    client
      .subscribe(DeviceAccessPort, "changed", {
        onEvent: (payload) => setListed(payload as { machines: AccessMachine[] }),
      })
      .then((subscription) => keep(() => void subscription.unsubscribe()))
      .catch(() => undefined);
    client
      .subscribe(DeviceAccessPort, "activity", {
        onEvent: (payload) => {
          const activity = payload as AccessActivity;
          setFeed((was) => {
            // A finished record replaces the same record's start.
            const rest = was.filter(
              (each) =>
                !(
                  each.record.machineId === activity.record.machineId &&
                  each.record.seq === activity.record.seq
                ),
            );
            return [activity, ...rest].slice(0, FEED_KEPT);
          });
        },
      })
      .then((subscription) => keep(() => void subscription.unsubscribe()))
      .catch(() => undefined);
    // The minutes left count down without a change from the server.
    const tick = setInterval(() => setMinutes((was) => was + 1), 30_000);
    return () => {
      live = false;
      clearInterval(tick);
      for (const stop of stops) stop();
    };
  }, [client, read, setListed]);

  const now = useThisComputer(client, listed?.machines ?? null, () => {
    // A notice about this computer ("… was removed") is stale once it is linked again.
    setSaid(null);
    void read();
  });

  const failedTo = (failure: unknown): void =>
    setSaid({ text: failureText(failure), failed: true });
  const deny = (id: string): void => {
    client.port(DeviceAccessPort).deny({ id }).then(take, failedTo);
  };
  const endJob = (machine: AccessMachine, threadId: string): void => {
    setSaid({ text: `The access to ${machine.alias} is ending.`, failed: false });
    client
      .port(DeviceAccessPort)
      .endJob({ machineId: machine.id, threadId })
      .then(({ sent }) => {
        setSaid(sent ? null : { text: `${machine.alias} is not connected.`, failed: false });
      }, failedTo);
  };

  const turnOff = (machine: AccessMachine): void => {
    setSaid({ text: `${machine.alias} is turning off.`, failed: false });
    client
      .port(DeviceAccessPort)
      .off({ machineId: machine.id })
      .then(({ sent }) => {
        setSaid(sent ? null : { text: `${machine.alias} is already off.`, failed: false });
      }, failedTo);
  };

  const remove = (machine: AccessMachine): void => {
    setRemoving(null);
    away(machine.id, () => client.port(DeviceAccessPort).remove({ machineId: machine.id })).then(
      (left) => {
        setListed(left);
        setSaid({
          text: `${machine.alias} was removed from this server. Its keys no longer work.`,
          failed: false,
        });
      },
      failedTo,
    );
  };

  if (machines === null)
    return (
      <p data-tour="access-panel" className="px-4 py-3 text-[0.8125rem] text-t3">
        {problem ?? "Loading computers…"}
      </p>
    );
  const open = (threadId: string): void =>
    openChat?.({ kind: "existing", threadId: threadId as ThreadId, sessionFile: null });
  const historyOf = (machine: AccessMachine): WhatRan => {
    const shown = opened === machine.id;
    return whatRan(
      machine,
      shown,
      shown && history !== null
        ? // What the panel heard since comes before what the server had kept.
          oneRowPerRun([...feed.filter((each) => each.record.machineId === machine.id), ...history])
        : null,
      () => toggle(machine.id),
      openChat,
    );
  };
  const others = machines.filter(({ id }) => id !== now?.machine?.id);
  return (
    <div data-tour="access-panel" className="flex flex-col">
      {problem !== null && (
        <p role="alert" className="px-4 pt-3 text-xs text-bad-ink">
          {problem}
        </p>
      )}
      {said !== null && (
        <p
          role="status"
          className={`px-4 pt-3 text-xs ${said.failed ? "text-bad-ink" : "text-t2"}`}
        >
          {said.text}
        </p>
      )}
      {now !== null && (
        <ThisComputer
          client={client}
          folder={folder}
          current={current}
          now={now}
          work={work}
          runs={runs}
          deny={deny}
          openChat={openChat === undefined ? undefined : open}
          history={now.machine === null ? null : historyOf(now.machine)}
        />
      )}
      {machines.length === 0 && (
        <p className="px-4 py-3 text-[0.8125rem] text-t3">
          No computers are linked. On a computer with the desktop app, select Set up agent access in
          this panel. On a server, run <code>omp-app-device enroll</code> with a one-time code from
          Settings → App → Devices.
        </p>
      )}
      {others.length > 0 && (
        <ul aria-label="Computers">
          {others.map((machine) => (
            <Computer
              key={machine.id}
              machine={machine}
              asks={work.asks.filter(({ machineId }) => machineId === machine.id)}
              jobs={work.jobs.filter(({ machineId }) => machineId === machine.id)}
              onPhones={work.phones.some(
                ({ machineId, phones }) => machineId === machine.id && phones.length > 0,
              )}
              runs={runs.filter(({ record }) => record.machineId === machine.id)}
              history={historyOf(machine)}
              removing={removing === machine.id}
              onRemoving={(on) => setRemoving(on ? machine.id : null)}
              onRemove={() => remove(machine)}
              onTurnOff={() => turnOff(machine)}
              onDeny={deny}
              onEnd={(threadId) => endJob(machine, threadId)}
              openChat={openChat === undefined ? undefined : open}
            />
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <p className="px-4 py-3 text-xs text-t3">
          Access is allowed at the computer itself, or on an iPhone or iPad that was added there. It
          can be ended from any device.
        </p>
      )}
    </div>
  );
}

/** A computer that is not the one this page runs on: what can be taken away from here, and what ran. */
function Computer({
  machine,
  asks,
  jobs,
  onPhones,
  runs,
  history,
  removing,
  onRemoving,
  onRemove,
  onTurnOff,
  onDeny,
  onEnd,
  openChat,
}: {
  readonly machine: AccessMachine;
  readonly asks: readonly AccessAsk[];
  readonly jobs: AccessWork["jobs"];
  /** A request can be allowed on an iPhone or iPad that was added there. */
  readonly onPhones: boolean;
  readonly runs: readonly AccessActivity[];
  readonly history: WhatRan;
  readonly removing: boolean;
  readonly onRemoving: (removing: boolean) => void;
  readonly onRemove: () => void;
  readonly onTurnOff: () => void;
  readonly onDeny: (id: string) => void;
  readonly onEnd: (threadId: string) => void;
  readonly openChat: ((threadId: string) => void) | undefined;
}): ReactNode {
  const last = lastConnected(machine);
  return (
    <li aria-label={machine.alias} className="border-b border-l1 px-4 py-3">
      <MachineHead
        name={machine.alias}
        state={machine.state}
        reviewPending={machine.reviewPending}
        onTurnOff={onTurnOff}
        menu={
          machine.state.on ? [] : [{ label: "Remove computer…", onPick: () => onRemoving(true) }]
        }
      />
      {/* The confirmation is a row of its own, away from the menu: a second click meant for something else never lands
          on it (one removed a laptop by accident, 2026-11-19). */}
      {removing && !machine.state.on && (
        <fieldset
          aria-label={`Remove ${machine.alias}?`}
          className="mt-2 min-w-0 rounded-md border border-l2 px-3 py-2"
        >
          <p className="text-xs text-t2">
            Remove {machine.alias} from this server? Its keys stop working immediately, and agents
            cannot reach it until it is linked again at the computer.
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              size="sm"
              variant="outline"
              className="max-sm:h-11"
              onClick={() => onRemoving(false)}
            >
              Cancel
            </Button>
            <Button size="sm" variant="destructive" className="max-sm:h-11" onClick={onRemove}>
              Remove {machine.alias}
            </Button>
          </div>
        </fieldset>
      )}
      {asks.length > 0 && (
        <ul aria-label={`Requests for ${machine.alias}`} className="mt-2 flex flex-col gap-2">
          {asks.map((ask) => (
            <RequestSummary
              key={ask.id}
              ask={ask}
              hint={`To allow this request, open the app on ${machine.alias}${
                onPhones ? ", or on an iPhone or iPad that was added there" : ""
              }.`}
              onDeny={() => onDeny(ask.id)}
            />
          ))}
        </ul>
      )}
      {jobs.length > 0 && (
        <ul aria-label={`Chats at work on ${machine.alias}`} className="mt-2 flex flex-col gap-2">
          {jobs.map((job) => (
            <JobCard
              key={job.threadId}
              job={job}
              chat={job.chat}
              runs={runs}
              disabled={false}
              onEnd={() => onEnd(job.threadId)}
              menu={
                openChat === undefined
                  ? []
                  : [{ label: "Open chat", onPick: () => openChat(job.threadId) }]
              }
            />
          ))}
        </ul>
      )}
      <div className="mt-2 flex items-center gap-2">
        {last !== null && <p className="text-xs text-t3">{last}</p>}
        {history.button}
      </div>
      {machine.state.on && machine.reach.length > 0 && (
        <p className="text-xs text-t3 [overflow-wrap:anywhere]">
          Reachable from this computer: {machine.reach.join(", ")}
        </p>
      )}
      {history.list}
    </li>
  );
}
