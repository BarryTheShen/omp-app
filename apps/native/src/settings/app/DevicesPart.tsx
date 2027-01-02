/**
 * App → Devices, as the web app's (`apps/ui/src/settings/Devices.tsx`): the devices paired with the app (Rename,
 * Remove, and It is mine for one whose words do not count as the person's yet), the requests waiting (Allow, Deny, with
 * which app a panel request is inside), and a code for a new device to scan or type.
 */

import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  asSentence,
  type DeviceOverview,
  DevicesPort,
  type PairedDevice,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { afterOutage } from "../../../../ui/src/follow";
import { useAskedFrom } from "../../../../ui/src/pairing/askedFrom";
import { DEVICE_KIND_WORDS } from "../../../../ui/src/pairing/deviceKinds";
import { panelInside, panelWarning } from "../../../../ui/src/pairing/panelWords";
import { runsWords, useDeviceRuns } from "../../../../ui/src/pairing/runs";
import { useDeviceEdits } from "../../../../ui/src/pairing/useDeviceEdits";
import { NOT_COUNTED, useVouched } from "../../../../ui/src/pairing/vouched";
import { relTime } from "../../../../ui/src/vendor/collab-web/lib/format";
import { Button, kit } from "../../dashboard/kit";
import { DEVICE_NAME } from "../../deviceName";
import { Section } from "../../UsageTab";
import { failureWords } from "./kit";
import { PairNew } from "./PairNew";
import { useKept, useReading } from "./useKept";

const day = (at: string): string =>
  new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function DevicesPart({ client }: { client: AppClient }) {
  const [listed, setOverview] = useKept<DeviceOverview>("devices");
  const [older, setOlder] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pairing, setPairing] = useState(false);
  const runs = useDeviceRuns(client);
  const reading = listed === null && !older && problem === null;
  useReading(client, "devices", reading);
  useEffect(() => {
    let alive = true;
    let stop: (() => void) | undefined;
    const read = (): void =>
      void client
        .port(DevicesPort)
        .list({})
        .then(
          (next) => alive && setOverview(next),
          (failure: unknown) => {
            if (!alive) return;
            if (failure instanceof AppFailure && failure.appError.code === "not_found")
              setOlder(true);
            else setProblem(`Could not load the devices. ${asSentence(failureWords(failure))}`);
          },
        );
    read();
    // A server replaced meanwhile tells nothing of what changed before it.
    const stopOutages = afterOutage(client, read);
    client
      .subscribe(DevicesPort, "changed", {
        onEvent: (list) => {
          if (alive) setOverview((now) => (now === null ? now : { ...now, ...list }));
        },
      })
      .then(
        (subscription) => {
          if (alive) stop = () => void subscription.unsubscribe();
          else void subscription.unsubscribe();
        },
        () => undefined,
      );
    return () => {
      alive = false;
      stopOutages();
      stop?.();
    };
  }, [client, setOverview]);
  const [overview, edits] = useDeviceEdits(client, listed, setOverview, (failure) =>
    setProblem(failure === null ? null : failureWords(failure)),
  );
  const fromOf = useAskedFrom(client, overview?.requests ?? []);
  const { counts, mine } = useVouched(client, overview?.devices.length, overview?.thisDeviceId);
  const rename = (device: PairedDevice): void =>
    Alert.prompt(
      "Rename",
      undefined,
      (typed) => {
        const name = typed.trim().slice(0, 60);
        if (name !== "") edits.rename(device.id, name);
      },
      "plain-text",
      device.name,
    );
  const remove = (device: PairedDevice, current: boolean): void =>
    Alert.alert(
      `Remove ${device.name}?`,
      current
        ? "This is the device you are using. Its windows close, and you must pair it again to use the app."
        : "Its windows close, and it must be paired again to use the app.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => edits.remove(device.id),
        },
      ],
    );

  return (
    <Section title="Devices">
      <Text style={kit.muted}>
        Each device is paired once and stays paired until you remove it here.
      </Text>
      {older ? (
        <Text style={kit.muted}>This server cannot pair devices yet. Update the server.</Text>
      ) : overview === null ? (
        reading ? (
          <Text style={kit.muted}>Loading…</Text>
        ) : null
      ) : (
        <View style={{ gap: 8 }}>
          {overview.requests.map((request) => (
            <View key={request.id} style={kit.card}>
              <Text style={kit.text}>
                {request.name} asks to pair and shows {request.code.slice(0, 3)}{" "}
                {request.code.slice(3)}
              </Text>
              {fromOf(request) === null ? null : <Text style={kit.muted}>{fromOf(request)}</Text>}
              {panelWarning(request) === null ? null : (
                <Text style={kit.muted}>{panelWarning(request)}</Text>
              )}
              <View style={kit.row}>
                <Button
                  label="Deny"
                  disabled={edits.answering}
                  onPress={() => edits.deny(request.id)}
                />
                <Button
                  label="Allow"
                  primary
                  disabled={edits.answering}
                  onPress={() => edits.allow(request.id)}
                />
              </View>
            </View>
          ))}
          {overview.devices.map((device) => {
            const current = device.id === overview.thisDeviceId;
            const ran = runs.find((each) => each.deviceId === device.id);
            const seen =
              device.lastSeenAt === null
                ? "Not connected yet"
                : `Last seen ${relTime(Date.parse(device.lastSeenAt))}`;
            return (
              <View key={device.id} style={kit.card} accessibilityLabel={device.name}>
                <Text style={kit.text}>
                  {device.name}
                  {current ? ` (this ${DEVICE_NAME})` : ""}
                </Text>
                <Text style={kit.note}>
                  {DEVICE_KIND_WORDS[device.kind]} · Paired {day(device.pairedAt)} · {seen}
                </Text>
                {panelInside(device) === null ? null : (
                  <Text style={kit.note}>In a panel inside {panelInside(device)}</Text>
                )}
                {ran === undefined ? null : (
                  <Text style={ran.newer === null ? kit.note : kit.muted}>{runsWords(ran)}</Text>
                )}
                {counts(device) ? null : (
                  <Text style={kit.muted}>
                    {mine === undefined ? NOT_COUNTED.elsewhere : NOT_COUNTED.here}
                  </Text>
                )}
                <View style={kit.row}>
                  {counts(device) || mine === undefined ? null : (
                    <Button
                      label="Confirm as mine"
                      primary
                      onPress={() => {
                        setProblem(null);
                        mine(device.id).catch((failure: unknown) =>
                          setProblem(failureWords(failure)),
                        );
                      }}
                    />
                  )}
                  <Button
                    label="Rename"
                    accessibilityLabel={`Rename ${device.name}`}
                    onPress={() => rename(device)}
                  />
                  <Button
                    label="Remove"
                    accessibilityLabel={`Remove ${device.name}`}
                    onPress={() => remove(device, current)}
                  />
                </View>
              </View>
            );
          })}
          <View style={kit.row}>
            <Button
              label={pairing ? "Close" : "Pair a new device"}
              onPress={() => setPairing(!pairing)}
            />
          </View>
          {pairing ? <PairNew client={client} /> : null}
        </View>
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
