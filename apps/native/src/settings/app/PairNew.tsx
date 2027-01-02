/**
 * Pairs a new device from the phone, as the web app does (`apps/ui/src/pairing/ShowCode.tsx`): with a code to scan, or for
 * a device without a camera one to type. Only one of them is on the screen: whoever enters a typed code is in at once.
 */

import type { AppClient } from "@omp-app/client";
import { DevicesPort, formatPairingCode, type PairingCode } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { type ReactNode, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { DEVICE_KIND_WORDS } from "../../../../ui/src/pairing/deviceKinds";
import { qrPath } from "../../../../ui/src/pairing/qr-path";
import { useShownCode } from "../../../../ui/src/pairing/useShownCode";
import { Button, kit } from "../../dashboard/kit";
import { failureWords } from "./kit";

export function PairNew({ client }: { client: AppClient }) {
  // A server from before December 27, 2026 makes only codes to type.
  const canScan = client.hasCapability("host.shown-codes");
  const [typed, setTyped] = useState(!canScan);
  return (
    <View style={kit.card}>
      {typed ? <CodeToType client={client} /> : <CodeToScan client={client} />}
      {canScan ? (
        <View style={kit.row}>
          <Button
            label={typed ? "Scan a code instead" : "Enter a code instead"}
            onPress={() => setTyped(!typed)}
          />
        </View>
      ) : null}
    </View>
  );
}

function CodeToType({ client }: { client: AppClient }) {
  const [code, setCode] = useState<PairingCode | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each round makes a code
  useEffect(() => {
    let alive = true;
    setProblem(null);
    client
      .port(DevicesPort)
      .newCode({})
      .then(
        (made) => alive && setCode(made),
        (failure: unknown) => alive && setProblem(failureWords(failure)),
      );
    return () => {
      alive = false;
    };
  }, [client, round]);
  return (
    <>
      {code === null ? null : (
        <>
          <Text selectable style={[kit.text, styles.code]}>
            {formatPairingCode(code.code)}
          </Text>
          <Text selectable style={kit.muted}>
            On the new device, open {code.address} and enter this code. Any device with this code is
            paired immediately. The code works once and expires after 10 minutes.
          </Text>
        </>
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      <View style={kit.row}>
        <Button label="New code" onPress={() => setRound(round + 1)} />
      </View>
    </>
  );
}

/** The code, and once a device scanned it, that device's name and six digits to allow or turn down in its place. */
function CodeToScan({ client }: { client: AppClient }) {
  const { code, answer, another } = useShownCode(client);
  const said = (words: string, next: string): ReactNode => (
    <>
      <Text style={kit.text}>{words}</Text>
      <View style={kit.row}>
        <Button label={next} onPress={another} />
      </View>
    </>
  );
  switch (code.state) {
    case "making":
      return <Text style={kit.muted}>Creating a code…</Text>;
    case "failed":
      return said(code.message, "New code");
    case "shown": {
      const { path, size } = qrPath(code.link);
      return (
        <>
          <View
            style={styles.qr}
            accessible
            accessibilityRole="image"
            accessibilityLabel="QR code for the new device to scan"
          >
            <Svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`}>
              <Path d={path} fill="#000" />
            </Svg>
          </View>
          <Text style={kit.muted}>
            In {brand.name} on the new device, select Scan a code and point the camera at this code.
            In a browser, use the device's camera.
          </Text>
          <Text style={kit.note}>
            After the scan, allow the device here. The code changes every two minutes and works for
            one device.
          </Text>
        </>
      );
    }
    case "asks":
      return (
        <>
          <Text style={kit.text}>
            {code.name} ({DEVICE_KIND_WORDS[code.kind]})
            {code.machine === null || code.name.includes(code.machine) ? "" : ` on ${code.machine}`}{" "}
            scanned the code and asks to pair. A paired device can use the app as you, including
            your chats, files and settings.
          </Text>
          <Text style={kit.muted}>The device should show the same digits:</Text>
          <Text style={[kit.text, styles.number]}>
            {code.number.slice(0, 3)} {code.number.slice(3)}
          </Text>
          <View style={kit.row}>
            <Button label="Deny" onPress={() => answer(false)} />
            <Button label="Allow" primary onPress={() => answer(true)} />
          </View>
        </>
      );
    case "allowed":
      return said(`${code.name} is paired.`, "Pair another device");
    case "denied":
      return said(`${code.name} was denied.`, "New code");
    case "twice":
      return said(
        "Two devices scanned this code, so neither was paired. If only one of them was yours, someone else saw the code.",
        "New code",
      );
    case "over":
      return said("The code has expired.", "New code");
  }
}

const styles = StyleSheet.create({
  // Black on white in every theme, as scanners read best.
  qr: {
    alignSelf: "center",
    width: 240,
    height: 240,
    padding: 6,
    borderRadius: 10,
    backgroundColor: "#fff",
  },
  code: { fontSize: 28, letterSpacing: 2 },
  number: { fontSize: 34, fontWeight: "600", letterSpacing: 3, fontVariant: ["tabular-nums"] },
});
