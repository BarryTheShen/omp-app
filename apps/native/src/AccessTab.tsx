/**
 * Agent access, as the omp app's panel shows it: the computers agents may reach through the app, as each computer says
 * it, what chats ask for there, their access that runs, and what ran. The phone can deny, end, turn off and remove. It
 * allows a request only where it was added at the computer, with Face ID. Command lines, results and times only.
 */
import type { AppClient } from "@omp-app/client";
import {
  type AccessActivity,
  type AccessAsk,
  type AccessMachine,
  DeviceAccessPort,
  type ThreadId,
} from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { moment } from "../../ui/src/clock";
import { useLastSeen } from "../../ui/src/lastSeen";
import { keptMachines, oneRowPerRun, useWhatRan } from "../../ui/src/panels/access/machines";
import type { Points } from "../../ui/src/panels/access/points";
import { lastConnected, shortState } from "../../ui/src/panels/access/time";
import { useAccessWork, useLastRuns } from "../../ui/src/panels/access/work";
import { useGone } from "../../ui/src/useAtPress";
import { JobCard, RequestCard, RequestSummary } from "./AccessCards";
import { canAllow, ThisDeviceLine, useThisDevice } from "./AccessPhone";
import type { Outcome } from "./accessKeys";
import { Icon } from "./chrome";
import { Button, Dot, kit } from "./dashboard/kit";
import { DEVICE_NAME } from "./deviceName";
import { isUnknownPort, sayFailure } from "./panelReads";
import { accessKeys } from "./scanning";
import { colors } from "./theme";

/** The most recent things that ran, as the tab keeps them while open. */
const FEED_KEPT = 200;

export function AccessTab({
  client,
  onOpenChat,
}: {
  client: AppClient;
  onOpenChat: (threadId: ThreadId) => void;
}) {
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
  const { open, history, toggle } = useWhatRan(client, (failure) =>
    setSaid({ text: sayFailure(failure), failed: true }),
  );
  const [, setMinutes] = useState(0);
  /** The computer whose Remove was pressed once: its confirmation row shows. */
  const [removing, setRemoving] = useState<string | null>(null);

  const read = useCallback(() => {
    client
      .port(DeviceAccessPort)
      .list({})
      .then(
        (read) => {
          setListed(read);
          setProblem(null);
        },
        (failure: unknown) =>
          setProblem(
            isUnknownPort(failure)
              ? "Agent access is not enabled on this server."
              : `The computers could not be listed: ${sayFailure(failure)}`,
          ),
      );
  }, [client, setListed]);
  useEffect(() => {
    read();
    let live = true;
    // A server replaced meanwhile tells of no change before it: the list is read again then.
    const stops: (() => void)[] = [client.onOutage(read)];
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
          setFeed((was) =>
            [
              activity,
              ...was.filter(
                (each) =>
                  !(
                    each.record.machineId === activity.record.machineId &&
                    each.record.seq === activity.record.seq
                  ),
              ),
            ].slice(0, FEED_KEPT),
          );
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

  const { work, take } = useAccessWork(client);
  const working = useMemo(
    () => machines?.filter(({ id }) => work.jobs.some(({ machineId }) => machineId === id)) ?? [],
    [machines, work],
  );
  const runs = useLastRuns(client, working, feed);
  const { device, readAgain } = useThisDevice();
  /** The phones a computer takes allowances from; undefined while it is not connected, or takes none. */
  const phonesOf = (machineId: string) =>
    work.phones.find((each) => each.machineId === machineId)?.phones;

  const failedTo = (failure: unknown): void => setSaid({ text: sayFailure(failure), failed: true });
  const deny = (id: string): void => {
    client.port(DeviceAccessPort).deny({ id }).then(take, failedTo);
  };
  const allow = async (
    alias: string,
    ask: AccessAsk,
    points: Points,
    sending: () => void,
  ): Promise<Outcome> => {
    const came = await accessKeys().allowRequest(client, alias, ask, points, sending);
    if (came === "done")
      client
        .port(DeviceAccessPort)
        .work({})
        .then(take, () => undefined);
    // The key may be gone, and this device is then to be added again.
    else readAgain();
    return came;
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

  if (machines === null) return <Text style={kit.muted}>{problem ?? "Loading computers…"}</Text>;
  // What the tab heard since comes before what the server had kept.
  const ran = (machineId: string): readonly AccessActivity[] =>
    oneRowPerRun([
      ...feed.filter(({ record }) => record.machineId === machineId),
      ...(history ?? []),
    ]);
  return (
    <View style={styles.tab}>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      <Text style={kit.note}>
        Access is allowed at the computer itself, or on an iPhone or iPad that was added there. It
        can be ended from any device.
      </Text>
      {said === null ? null : (
        <Text style={said.failed ? kit.problem : kit.note} accessibilityLiveRegion="polite">
          {said.text}
        </Text>
      )}
      {machines.length === 0 ? (
        <Text style={kit.muted}>
          No computers are linked. On a computer with the desktop app, select Set up agent access in
          its Agent access panel. On a server, run omp-app-device enroll with a one-time code from
          Settings → App → Devices.
        </Text>
      ) : (
        machines.map((machine) => (
          <View key={machine.id} style={styles.machine}>
            <View style={kit.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`History of ${machine.alias}`}
                accessibilityState={{ expanded: open === machine.id }}
                onPress={() => toggle(machine.id)}
                style={[kit.row, kit.grow, styles.name]}
              >
                <Icon
                  name={open === machine.id ? "chevron.down" : "chevron.right"}
                  size={12}
                  color={colors.muted}
                />
                <Dot color={machine.state.on ? colors.accent : colors.border} />
                <Text style={[kit.text, kit.grow]} numberOfLines={1}>
                  {machine.alias}
                </Text>
              </Pressable>
              {machine.state.on ? (
                <Button
                  label="Turn off"
                  accessibilityLabel={`Turn off ${machine.alias}`}
                  onPress={() => turnOff(machine)}
                />
              ) : (
                <Button
                  label="Remove"
                  accessibilityLabel={`Remove ${machine.alias}`}
                  onPress={() => setRemoving(removing === machine.id ? null : machine.id)}
                />
              )}
            </View>
            {/* The confirmation is a row of its own, away from Remove: a second tap meant for something else never
                lands on it. */}
            {removing === machine.id && !machine.state.on ? (
              <View style={styles.confirm} accessibilityLabel={`Remove ${machine.alias}?`}>
                <Text style={kit.muted}>
                  Remove {machine.alias} from this server? Its keys stop working immediately, and
                  agents cannot reach it until it is linked again at the computer.
                </Text>
                <View style={kit.row}>
                  <Button label="Cancel" onPress={() => setRemoving(null)} />
                  <Button label={`Remove ${machine.alias}`} onPress={() => remove(machine)} />
                </View>
              </View>
            ) : null}
            <Text style={kit.note}>
              {[shortState(machine.state, machine.reviewPending), lastConnected(machine)]
                .filter((each) => each !== null)
                .join(" · ")}
            </Text>
            {work.asks
              .filter(({ machineId }) => machineId === machine.id)
              .map((ask) =>
                canAllow(device, machine.id, phonesOf(machine.id)) ? (
                  <RequestCard
                    key={ask.id}
                    client={client}
                    ask={ask}
                    alias={machine.alias}
                    others={work.jobs.flatMap(({ machineId, threadId, chat }) =>
                      machineId === machine.id && threadId !== ask.threadId ? [chat] : [],
                    )}
                    onAllow={(points, sending) => allow(machine.alias, ask, points, sending)}
                    onDeny={() => deny(ask.id)}
                  />
                ) : (
                  <RequestSummary
                    key={ask.id}
                    ask={ask}
                    hint={`To allow this request, open the app on ${machine.alias}${
                      device === null || phonesOf(machine.id) === undefined
                        ? ""
                        : `, or add this ${DEVICE_NAME} below`
                    }.`}
                    onDeny={() => deny(ask.id)}
                  />
                ),
              )}
            {work.jobs
              .filter(({ machineId }) => machineId === machine.id)
              .map((job) => (
                <JobCard
                  key={job.threadId}
                  job={job}
                  runs={runs.filter(({ record }) => record.machineId === machine.id)}
                  onOpenChat={() => onOpenChat(job.threadId as ThreadId)}
                  onEnd={() => endJob(machine, job.threadId)}
                />
              ))}
            {machine.state.on && machine.reach.length > 0 ? (
              <Text style={kit.note}>Reachable from this computer: {machine.reach.join(", ")}</Text>
            ) : null}
            {device === null || phonesOf(machine.id) === undefined ? null : (
              <ThisDeviceLine
                client={client}
                machine={machine}
                allows={canAllow(device, machine.id, phonesOf(machine.id))}
                onChanged={readAgain}
                onSaid={setSaid}
              />
            )}
            {open === machine.id ? (
              history === null || ran(machine.id).length === 0 ? (
                <Text style={kit.note}>
                  {history === null ? "Loading history…" : "No commands have run on this computer."}
                </Text>
              ) : (
                ran(machine.id).map((activity) => (
                  <ActivityRow
                    key={activity.record.seq}
                    activity={activity}
                    onOpenChat={onOpenChat}
                  />
                ))
              )
            ) : null}
          </View>
        ))
      )}
    </View>
  );
}

/** One thing that ran: its command line, when, how it ended, and whether the computer's signature checked out. */
function ActivityRow({
  activity,
  onOpenChat,
}: {
  activity: AccessActivity;
  onOpenChat: (threadId: ThreadId) => void;
}) {
  const { record, threadId } = activity;
  const seconds =
    record.endedAt === null
      ? 0
      : Math.max(0, Math.round((Date.parse(record.endedAt) - Date.parse(record.startedAt)) / 1000));
  // No exit code: its session was cut off or access turned off while it ran.
  const ended =
    record.endedAt === null
      ? "running"
      : record.exitCode === null
        ? `ended with its session · ${seconds} s`
        : `exit code ${record.exitCode} · ${seconds} s`;
  return (
    <View style={styles.activity}>
      <Text style={styles.command} selectable>
        {record.command}
      </Text>
      <Text style={kit.note}>
        {moment(record.startedAt)} · {ended}
        {record.sudo ? " · sudo allowed" : ""}
        {threadId === null ? " · not from a chat" : ""}
      </Text>
      {activity.verified ? null : (
        <Text style={kit.problem}>
          The computer's signature could not be verified. This record may be inaccurate.
        </Text>
      )}
      {threadId === null ? null : (
        <Pressable
          accessibilityRole="link"
          onPress={() => onOpenChat(threadId as ThreadId)}
          hitSlop={6}
        >
          <Text style={styles.link}>Open the chat</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tab: { gap: 10 },
  machine: {
    gap: 6,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  name: { gap: 8, minHeight: 34 },
  confirm: {
    gap: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  activity: {
    gap: 3,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  command: { color: colors.text, fontSize: 12, fontFamily: "Menlo" },
  link: { color: colors.accent, fontSize: 13 },
});
