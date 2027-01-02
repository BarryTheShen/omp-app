/**
 * This device's own line under a computer: whether requests can be allowed on it, adding it with the code on the
 * computer's screen, and taking it off.
 */
import type { AppClient } from "@omp-app/client";
import {
  type AccessMachine,
  type AccessPhone,
  type PhoneCode,
  readPhoneCode,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Modal, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Outcome, ThisDevice } from "./accessKeys";
import { showSheet } from "./actionSheet";
import { Button, kit } from "./dashboard/kit";
import { DEVICE_NAME } from "./deviceName";
import { accessKeys, canScan, scanning } from "./scanning";

/** This device as the computers know it; null before it was read, and where the app file cannot scan. */
export function useThisDevice(): {
  readonly device: ThisDevice | null;
  /** Reads it again, after it was added to a computer or taken off. */
  readonly readAgain: () => void;
} {
  const [device, setDevice] = useState<ThisDevice | null>(null);
  const [times, setTimes] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `times` asks for it again
  useEffect(() => {
    let live = true;
    if (canScan)
      accessKeys()
        .thisDevice()
        .then(
          (read) => {
            if (live) setDevice(read);
          },
          () => undefined,
        );
    return () => {
      live = false;
    };
  }, [times]);
  return { device, readAgain: () => setTimes((was) => was + 1) };
}

/**
 * Whether requests on this computer can be allowed here: the computer lists this device, which still has its key, and
 * the server calls the computer by its own name.
 */
export const canAllow = (
  device: ThisDevice | null,
  { id: machineId, alias }: Pick<AccessMachine, "id" | "alias">,
  listed: readonly AccessPhone[] | undefined,
): boolean =>
  device?.computers.some((each) => each.machineId === machineId && each.name === alias) === true &&
  listed?.some(({ id }) => id === device.id) === true;

export function ThisDeviceLine({
  client,
  machine,
  allows,
  onChanged,
  onSaid,
}: {
  client: AppClient;
  machine: AccessMachine;
  /** Requests can be allowed here now. */
  allows: boolean;
  onChanged: () => void;
  onSaid: (said: { readonly text: string; readonly failed: boolean } | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [scans, setScans] = useState(false);
  const { alias } = machine;

  const run = async (
    step: (keys: ReturnType<typeof accessKeys>) => Promise<Outcome>,
    done: string,
  ): Promise<void> => {
    setBusy(true);
    onSaid(null);
    const came = await step(accessKeys());
    setBusy(false);
    onChanged();
    if (came !== "canceled")
      onSaid(
        came === "done" ? { text: done, failed: false } : { text: came.problem, failed: true },
      );
  };
  const scanned = (code: PhoneCode): void => {
    setScans(false);
    void run(
      (keys) => keys.addDevice(client, code),
      `Requests on ${alias} can now be allowed on this ${DEVICE_NAME}.`,
    );
  };
  const remove = (): void =>
    showSheet(
      {
        title: `Remove this ${DEVICE_NAME} from ${alias}?`,
        message: "To add it again, you need the computer and its password.",
        options: ["Remove", "Cancel"],
        cancelButtonIndex: 1,
        destructiveButtonIndex: 0,
      },
      (index) => {
        if (index === 0)
          void run(
            (keys) => keys.removeDevice(client, machine),
            `This ${DEVICE_NAME} was removed from ${alias}.`,
          );
      },
    );

  return (
    <View style={kit.row}>
      <Text style={[kit.note, kit.grow]}>
        {busy
          ? "One moment…"
          : allows
            ? `Requests can be allowed on this ${DEVICE_NAME}, except sudo.`
            : `Requests cannot be allowed on this ${DEVICE_NAME} yet.`}
      </Text>
      <Button
        label={allows ? `Remove ${DEVICE_NAME}` : `Add ${DEVICE_NAME}…`}
        accessibilityLabel={
          allows
            ? `Remove this ${DEVICE_NAME} from ${alias}`
            : `Add this ${DEVICE_NAME} to ${alias}`
        }
        disabled={busy}
        onPress={allows ? remove : () => setScans(true)}
      />
      {scans ? (
        <CodeScanner machine={machine} onScanned={scanned} onCancel={() => setScans(false)} />
      ) : null}
    </View>
  );
}

/** The camera over the whole screen, for the code of this one computer. */
function CodeScanner({
  machine: { id, alias },
  onScanned,
  onCancel,
}: {
  machine: AccessMachine;
  onScanned: (code: PhoneCode) => void;
  onCancel: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { ScanScreen } = scanning();
  return (
    <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={onCancel}>
      <View style={[styles.scanner, { paddingBottom: insets.bottom }]}>
        <ScanScreen
          read={(text) => {
            const code = readPhoneCode(text);
            return code?.machineId === id && code.name === alias ? code : null;
          }}
          hint={`On ${alias}, open Agent access and select Add iPhone or iPad. Then scan the code it shows.`}
          different={`This code is for something else. Scan the one under Add iPhone or iPad on ${alias}.`}
          refused="This app cannot use the camera. Turn it on in the iOS settings."
          onScanned={onScanned}
          onCancel={onCancel}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Dark as the camera above it, which the iPhone's rounded foot continues.
  scanner: { flex: 1, backgroundColor: "#000" },
});
