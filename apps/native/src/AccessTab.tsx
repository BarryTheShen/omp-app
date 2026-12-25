/**
 * Agent access, as the omp app's panel shows it: the computers agents may reach through the app, each one's state as the
 * computer says it, and what ran on them. The phone can turn a computer off or remove it; turning one on happens only at
 * that computer, with its owner's password. Command lines, results and times only.
 */
import type { AppClient } from "@omp-app/client";
import {
  type AccessActivity,
  type AccessMachine,
  DeviceAccessPort,
  type ThreadId,
} from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { clock, timeLeft } from "../../ui/src/panels/access/time";
import { useGone } from "../../ui/src/useAtPress";
import { Icon } from "./chrome";
import { Button, Dot, kit } from "./dashboard/kit";
import { isUnknownPort, sayFailure } from "./panelReads";
import { colors } from "./theme";

/** The most recent things that ran, as the tab keeps them while open. */
const FEED_KEPT = 200;

/** A command's start and its end are two records with one `seq`: the finished one is shown, in the place of the first. */
function oneRowPerRun(activity: readonly AccessActivity[]): AccessActivity[] {
  const rows = new Map<string, AccessActivity>();
  for (const each of activity) {
    const key = `${each.record.machineId}-${each.record.seq}`;
    const kept = rows.get(key);
    if (kept === undefined || (kept.record.endedAt === null && each.record.endedAt !== null))
      rows.set(key, each);
  }
  return [...rows.values()];
}

function stateText(machine: AccessMachine): string {
  if (machine.state.on) {
    const sessions = machine.state.sessions;
    const sudo =
      machine.state.sudoUntil === null ? "" : ` · sudo until ${clock(machine.state.sudoUntil)}`;
    return `On · ${timeLeft(machine.state.until)} · ${sessions} session${sessions === 1 ? "" : "s"}${sudo}`;
  }
  if (machine.reviewPending) return "Off · review required on the computer";
  return machine.lastSeenAt === null
    ? "Off · never connected"
    : `Off · last connected ${new Date(machine.lastSeenAt).toLocaleString()}`;
}

export function AccessTab({
  client,
  onOpenChat,
}: {
  client: AppClient;
  onOpenChat: (threadId: ThreadId) => void;
}) {
  const [listed, setMachines] = useState<readonly AccessMachine[] | null>(null);
  // A computer removed is gone from the press on.
  const { gone, away } = useGone<string>();
  const machines = useMemo(
    () => listed?.filter((machine) => !gone.has(machine.id)) ?? null,
    [listed, gone],
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<{ readonly text: string; readonly failed: boolean } | null>(
    null,
  );
  const [feed, setFeed] = useState<readonly AccessActivity[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [history, setHistory] = useState<readonly AccessActivity[]>([]);
  /** The computer whose Remove was pressed once: its confirmation row shows. */
  const [removing, setRemoving] = useState<string | null>(null);

  const read = useCallback(() => {
    client
      .port(DeviceAccessPort)
      .list({})
      .then(
        (read) => {
          setMachines(read.machines);
          setProblem(null);
        },
        (failure: unknown) =>
          setProblem(
            isUnknownPort(failure)
              ? "Agent access is not enabled on this server."
              : `The computers could not be listed: ${sayFailure(failure)}`,
          ),
      );
  }, [client]);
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
        onEvent: (payload) => setMachines((payload as { machines: AccessMachine[] }).machines),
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
    const tick = setInterval(() => setMachines((was) => (was === null ? was : [...was])), 30_000);
    return () => {
      live = false;
      clearInterval(tick);
      for (const stop of stops) stop();
    };
  }, [client, read]);

  const toggle = (machineId: string): void => {
    if (open === machineId) {
      setOpen(null);
      return;
    }
    setOpen(machineId);
    setHistory([]);
    client
      .port(DeviceAccessPort)
      .history({ machineId, limit: 100 })
      .then(({ activity }) => setHistory(oneRowPerRun(activity)))
      .catch((failure: unknown) => setSaid({ text: sayFailure(failure), failed: true }));
  };
  const turnOff = (machine: AccessMachine): void => {
    setSaid({ text: `${machine.alias} is turning off.`, failed: false });
    client
      .port(DeviceAccessPort)
      .off({ machineId: machine.id })
      .then(
        ({ sent }) => {
          if (!sent) setSaid({ text: `${machine.alias} is already off.`, failed: false });
        },
        (failure: unknown) => setSaid({ text: sayFailure(failure), failed: true }),
      );
  };
  const remove = (machine: AccessMachine): void => {
    setRemoving(null);
    away(machine.id, () => client.port(DeviceAccessPort).remove({ machineId: machine.id })).then(
      ({ machines: left }) => {
        setMachines(left);
        if (open === machine.id) setOpen(null);
        setSaid({
          text: `${machine.alias} was removed from this server; its keys no longer work.`,
          failed: false,
        });
      },
      (failure: unknown) => setSaid({ text: sayFailure(failure), failed: true }),
    );
  };

  if (problem !== null) return <Text style={kit.muted}>{problem}</Text>;
  if (machines === null) return <Text style={kit.muted}>Loading computers…</Text>;
  const aliasOf = (machineId: string) => machines.find((each) => each.id === machineId)?.alias;
  return (
    <View style={styles.tab}>
      <Text style={kit.note}>
        Agents can reach a computer only while agent access is on. Access can be turned on only at
        the computer itself, in its desktop app's Agent access panel or with omp-app-device on. It
        can be turned off from any device.
      </Text>
      {said === null ? null : (
        <Text style={said.failed ? kit.problem : kit.note} accessibilityLiveRegion="polite">
          {said.text}
        </Text>
      )}
      {machines.length === 0 ? (
        <Text style={kit.muted}>
          No computers are linked. On a computer with the desktop app, use Set up agent access in
          its Agent access panel. On a server, run omp-app-device enroll with a one-time code from
          Settings → App → Devices.
        </Text>
      ) : (
        machines.map((machine) => (
          <View key={machine.id} style={styles.machine}>
            <View style={kit.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${machine.alias}: what ran`}
                accessibilityState={{ expanded: open === machine.id }}
                onPress={() => toggle(machine.id)}
                style={[kit.row, kit.grow, styles.name]}
              >
                <Icon
                  name={open === machine.id ? "chevron.down" : "chevron.right"}
                  size={12}
                  color={colors.muted}
                />
                <Dot color={machine.state.on ? colors.danger : colors.border} />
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
            <Text style={kit.note}>{stateText(machine)}</Text>
            {machine.state.on && machine.reach.length > 0 ? (
              <Text style={kit.note}>Reachable from this computer: {machine.reach.join("; ")}</Text>
            ) : null}
            {open === machine.id ? (
              history.length === 0 ? (
                <Text style={kit.note}>No commands have run on this computer.</Text>
              ) : (
                history.map((activity) => (
                  <ActivityRow
                    key={`${activity.record.seq}-${activity.record.endedAt ?? "running"}`}
                    activity={activity}
                    alias={machine.alias}
                    onOpenChat={onOpenChat}
                  />
                ))
              )
            ) : null}
          </View>
        ))
      )}
      <Text style={styles.heading}>Recent activity</Text>
      {feed.length === 0 ? (
        <Text style={kit.note}>No activity since this tab was opened.</Text>
      ) : (
        feed.map((activity) => (
          <ActivityRow
            key={`${activity.record.machineId}-${activity.record.seq}`}
            activity={activity}
            alias={aliasOf(activity.record.machineId)}
            onOpenChat={onOpenChat}
          />
        ))
      )}
    </View>
  );
}

/** One thing that ran: its command line, where, when, how it ended, and whether the computer's signature checked out. */
function ActivityRow({
  activity,
  alias,
  onOpenChat,
}: {
  activity: AccessActivity;
  alias: string | undefined;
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
        {alias ?? "Unknown computer"} · {new Date(record.startedAt).toLocaleTimeString()} · {ended}
        {record.sudo ? " · sudo allowed" : ""}
        {threadId === null ? " · not from a chat" : ""}
      </Text>
      {activity.verified ? null : (
        <Text style={kit.problem}>
          The computer's signature could not be verified; this record may be inaccurate.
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
  heading: { color: colors.text, fontSize: 13, fontWeight: "600", marginTop: 8 },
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
