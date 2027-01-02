/**
 * Pairing: a code that a paired device shows is scanned, and that device allows this one; or the server's address is
 * typed, then either a request another paired device allows or a one-time code. Both devices show the same 6 digits as
 * one is to be allowed. Paired, the key goes to `onPaired` to be kept.
 */
import { readScanLink, type ScanLink } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, StyleSheet, Text, TextInput } from "react-native";
import { DEVICE_NAME } from "./deviceName";
import { PairButton as Button } from "./PairButton";
import { askToPair, claimPairing, enterPairingCode, serverOrigin } from "./pairing";
import type { SavedServer } from "./saved";
import { canScan, scanning } from "./scanning";
import { colors } from "./theme";

/** How often a waiting request asks whether it was answered. */
const CLAIM_EVERY_MS = 2_000;

const SCANNED_TWICE =
  "Another device also scanned this code, so neither device was paired. Create a new code there and scan it.";

type Step =
  | { readonly kind: "address" }
  | { readonly kind: "scan" }
  /** A code was scanned; nothing is sent before the person said yes to its server's name. */
  | { readonly kind: "scanned"; readonly link: ScanLink }
  | { readonly kind: "asking"; readonly origin: string }
  | {
      readonly kind: "waiting";
      readonly origin: string;
      readonly requestId: string;
      readonly digits: string;
      /** After a scan: this device's own bytes, which collect the key. */
      readonly scanner?: string;
    }
  | { readonly kind: "code"; readonly origin: string };

export function PairScreen({
  onPaired,
  notice,
}: {
  onPaired: (server: SavedServer) => void;
  /** Why the app is back here, when the server ended the pairing. */
  notice: string | null;
}) {
  const [step, setStep] = useState<Step>({ kind: "address" });
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(notice);

  // A waiting request asks every 2 seconds whether it was allowed, until it was answered or ran out.
  useEffect(() => {
    if (step.kind !== "waiting") return;
    let stopped = false;
    // A poll still waiting for its answer skips the next tick: the polls never overlap.
    let asking = false;
    const timer = setInterval(async () => {
      if (asking) return;
      asking = true;
      const answer = await claimPairing(step.origin, step.requestId, step.scanner).finally(() => {
        asking = false;
      });
      if (stopped) return;
      if (!answer.ok) {
        setProblem(answer.message);
        return;
      }
      const claimed = answer.value;
      if (claimed.status === "waiting") {
        // The server answers again: a problem from an earlier poll is over.
        setProblem(null);
        return;
      }
      if (claimed.status === "paired" && claimed.key !== undefined) {
        stopped = true;
        onPaired({ origin: step.origin, deviceId: claimed.deviceId, key: claimed.key });
        return;
      }
      stopped = true;
      setProblem(
        claimed.status === "denied"
          ? "The request was denied."
          : claimed.status === "twice"
            ? SCANNED_TWICE
            : "The request expired. Ask again.",
      );
      setStep({ kind: "address" });
    }, CLAIM_EVERY_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [step, onPaired]);

  const origin = serverOrigin(address);

  async function ask() {
    if (origin === null) return;
    setProblem(null);
    setBusy(true);
    setStep({ kind: "asking", origin });
    const answer = await askToPair(origin, DEVICE_NAME);
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.message);
      setStep({ kind: "address" });
      return;
    }
    setStep({
      kind: "waiting",
      origin,
      requestId: answer.value.requestId,
      digits: answer.value.code,
    });
  }

  async function askTheScreen(link: ScanLink) {
    setProblem(null);
    setBusy(true);
    const answer = await scanning().askScreen(link, DEVICE_NAME);
    setBusy(false);
    // A lost answer: the same code may be tried again.
    if (!answer.ok) {
      setProblem(answer.message);
      return;
    }
    const asked = answer.value;
    if (asked.status !== "waiting") {
      setProblem(
        asked.status === "twice"
          ? SCANNED_TWICE
          : "This code is no longer valid. Scan the code on the screen now.",
      );
      setStep({ kind: "address" });
      return;
    }
    const { requestId, scanner, number } = asked;
    setStep({ kind: "waiting", origin: link.origin, requestId, scanner, digits: number });
  }

  async function pairWithCode(server: string) {
    setProblem(null);
    setBusy(true);
    const answer = await enterPairingCode(server, code, DEVICE_NAME);
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.message);
      return;
    }
    const entered = answer.value;
    if (entered.status === "paired" && entered.key !== undefined) {
      onPaired({ origin: server, deviceId: entered.deviceId, key: entered.key });
      return;
    }
    setProblem(
      entered.status === "wrong"
        ? `Incorrect code. ${entered.triesLeft} tries left.`
        : "The code is no longer valid. Create a new one on the server.",
    );
  }

  if (step.kind === "scan") {
    const { ScanScreen } = scanning();
    return (
      <ScanScreen
        read={readScanLink}
        hint="On a paired device, open Settings → App → Devices and select Pair a new device."
        different="This is a different type of code. Scan the code under Pair a new device."
        refused="This app cannot use the camera. Turn it on in the iOS settings, or go back and enter your server's address."
        onScanned={(link) => setStep({ kind: "scanned", link })}
        onCancel={() => setStep({ kind: "address" })}
      />
    );
  }

  return (
    // The fields and buttons move up above the keyboard, so Pair stays in reach while a code is typed.
    <KeyboardAvoidingView style={styles.screen} behavior="padding">
      <Text style={styles.title}>Pair with your {brand.name} server</Text>
      {step.kind === "scanned" ? (
        <>
          <Text style={styles.note}>
            Pair this {DEVICE_NAME} with <Text style={styles.host}>{step.link.host}</Text>?
          </Text>
          <Text style={styles.note}>
            Continue only if this is your server. The screen that shows the code then asks you to
            allow this {DEVICE_NAME}.
          </Text>
          <Button label="Pair" onPress={() => askTheScreen(step.link)} disabled={busy} />
          <Button
            label="Cancel"
            quiet
            onPress={() => {
              setProblem(null);
              setStep({ kind: "address" });
            }}
          />
        </>
      ) : null}
      {canScan && (step.kind === "address" || step.kind === "asking") ? (
        <>
          <Text style={styles.note}>
            On a paired device, open Settings → App → Devices and select Pair a new device.
          </Text>
          <Button
            label="Scan a code"
            disabled={busy}
            onPress={() => {
              setProblem(null);
              setStep({ kind: "scan" });
            }}
          />
          <Text style={[styles.note, styles.or]}>Or enter your server's address:</Text>
        </>
      ) : null}
      {step.kind === "address" || step.kind === "asking" ? (
        <>
          {/* The field keeps its own text, as the code's does: a controlled field drops keys typed while the app is busy
            starting (only "h" of an address arrived, 2026-12-03). Coming back from the code step, it starts with the
            address typed before. */}
          <TextInput
            style={styles.field}
            defaultValue={address}
            onChangeText={setAddress}
            placeholder="https://your-server"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            accessibilityLabel="Server address"
          />
          <Button
            label="Use a paired device"
            quiet={canScan}
            onPress={ask}
            disabled={origin === null || busy}
          />
          <Button
            label="Enter a code instead"
            quiet
            disabled={origin === null || busy}
            onPress={() => origin !== null && setStep({ kind: "code", origin })}
          />
        </>
      ) : null}
      {step.kind === "waiting" ? (
        <>
          <Text style={styles.note}>
            {step.scanner === undefined
              ? `Allow this ${DEVICE_NAME} on a paired device. It shows the same digits:`
              : "On the screen that showed the code, select Allow if it shows these digits:"}
          </Text>
          {/* Read out one by one. */}
          <Text
            style={styles.digits}
            accessibilityLabel={`Pairing digits ${step.digits.split("").join(" ")}`}
          >
            {step.digits.slice(0, 3)} {step.digits.slice(3)}
          </Text>
          <ActivityIndicator color={colors.muted} />
          <Button label="Cancel" quiet onPress={() => setStep({ kind: "address" })} />
        </>
      ) : null}
      {step.kind === "code" ? (
        <>
          <Text style={styles.note}>
            Create a code on the server with omp-app pair, or in Settings → App → Devices.
          </Text>
          {/* The field keeps its own text (no `value`): a controlled field drops keys typed fast, as a code often is. */}
          <TextInput
            style={styles.field}
            onChangeText={setCode}
            placeholder="One-time code"
            placeholderTextColor={colors.muted}
            autoFocus
            autoCapitalize="characters"
            autoCorrect={false}
            accessibilityLabel="One-time code"
          />
          <Button
            label="Pair"
            onPress={() => pairWithCode(step.origin)}
            disabled={code.trim().length === 0 || busy}
          />
          <Button label="Back" quiet onPress={() => setStep({ kind: "address" })} />
        </>
      ) : null}
      {busy ? <ActivityIndicator color={colors.muted} /> : null}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  // No wider than a large phone's: in the middle of a wide window.
  screen: {
    flex: 1,
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
    padding: 24,
    gap: 14,
    justifyContent: "center",
  },
  title: { color: colors.text, fontSize: 22, fontWeight: "600", marginBottom: 8 },
  note: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  host: { color: colors.text, fontWeight: "600" },
  or: { marginTop: 14 },
  field: {
    color: colors.text,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 17,
  },
  digits: {
    color: colors.text,
    fontSize: 40,
    letterSpacing: 8,
    fontVariant: ["tabular-nums"],
    textAlign: "center",
  },
  problem: { color: colors.danger, fontSize: 15 },
});
