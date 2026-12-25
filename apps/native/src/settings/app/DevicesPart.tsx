/**
 * App → Devices, as the web app's (`apps/ui/src/settings/Devices.tsx`): the devices paired with the app (Rename,
 * Remove), the requests waiting (Allow, Deny, with which app a panel request is inside), and a one-time code for a new
 * device. The web app's QR code is left out: the code is read off the phone and typed on the other device.
 */
import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type DeviceOverview,
  DevicesPort,
  formatPairingCode,
  type PairedDevice,
  type PairingCode,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { DEVICE_KIND_WORDS } from "../../../../ui/src/pairing/deviceKinds";
import { panelInside, panelWarning } from "../../../../ui/src/pairing/panelWords";
import { runsWords, useDeviceRuns } from "../../../../ui/src/pairing/runs";
import { useDeviceEdits } from "../../../../ui/src/pairing/useDeviceEdits";
import { relTime } from "../../../../ui/src/vendor/collab-web/lib/format";
import { Button, kit } from "../../dashboard/kit";
import { Section } from "../../UsageTab";
import { failureWords } from "./kit";
import { useKept, useReading } from "./useKept";

const day = (at: string): string =>
  new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function DevicesPart({ client }: { client: AppClient }) {
  const [listed, setOverview] = useKept<DeviceOverview>("devices");
  const [older, setOlder] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [code, setCode] = useState<PairingCode | null>(null);
  const runs = useDeviceRuns(client);
  const reading = listed === null && !older && problem === null;
  useReading(client, "devices", reading);
  useEffect(() => {
    let alive = true;
    let stop: (() => void) | undefined;
    client
      .port(DevicesPort)
      .list({})
      .then(
        (next) => alive && setOverview(next),
        (failure: unknown) => {
          if (!alive) return;
          if (failure instanceof AppFailure && failure.appError.code === "not_found")
            setOlder(true);
          else setProblem(`Could not read the devices: ${failureWords(failure)}`);
        },
      );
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
      stop?.();
    };
  }, [client, setOverview]);
  const [overview, edits] = useDeviceEdits(client, listed, setOverview, (failure) =>
    setProblem(failure === null ? null : failureWords(failure)),
  );
  const devices = client.port(DevicesPort);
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
        ? "This is the device you are using: its windows close, and it pairs again to come back."
        : "Its windows close, and it pairs again to come back.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => edits.remove(device.id),
        },
      ],
    );
  const newCode = (): void => {
    setProblem(null);
    devices.newCode({}).then(setCode, (failure: unknown) => setProblem(failureWords(failure)));
  };

  return (
    <Section title="Devices">
      <Text style={kit.muted}>
        Each device that opens the app is paired once, and stays paired until you remove it here.
      </Text>
      {older ? (
        <Text style={kit.muted}>This app server cannot pair devices yet; it needs an update.</Text>
      ) : overview === null ? (
        reading ? (
          <Text style={kit.muted}>Reading…</Text>
        ) : null
      ) : (
        <View style={{ gap: 8 }}>
          {overview.requests.map((request) => (
            <View key={request.id} style={kit.card}>
              <Text style={kit.text}>
                {request.name} asks to pair, showing {request.code.slice(0, 3)}{" "}
                {request.code.slice(3)}
              </Text>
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
                  {current ? " (this iPhone)" : ""}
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
                <View style={kit.row}>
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
            <Button label={code === null ? "Pair a new device" : "New code"} onPress={newCode} />
          </View>
          {code === null ? null : (
            <View style={kit.card}>
              <Text selectable style={[kit.text, { fontSize: 28, letterSpacing: 2 }]}>
                {formatPairingCode(code.code)}
              </Text>
              <Text selectable style={kit.muted}>
                On the new device, open {code.address} and enter this code.
              </Text>
            </View>
          )}
        </View>
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
