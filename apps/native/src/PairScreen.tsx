/**
 * Pairing: the server's address, then either a request another paired device allows (its 6 digits shown here, and on
 * that device) or a one-time code. Paired, the key goes to `onPaired` to be kept.
 */
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
} from "react-native";
import { askToPair, claimPairing, enterPairingCode, serverOrigin } from "./pairing";
import type { SavedServer } from "./saved";
import { colors } from "./theme";

/** How often a waiting request asks whether it was answered. */
const CLAIM_EVERY_MS = 2_000;

const DEVICE_NAME = Platform.OS === "ios" && Platform.isPad ? "iPad" : "iPhone";

type Step =
  | { readonly kind: "address" }
  | { readonly kind: "asking"; readonly origin: string }
  | {
      readonly kind: "waiting";
      readonly origin: string;
      readonly requestId: string;
      readonly digits: string;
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
      const answer = await claimPairing(step.origin, step.requestId).finally(() => {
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
          ? "The request was refused."
          : "The request ran out of time. Ask again.",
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
        ? `That code is not right. ${entered.triesLeft} tries left.`
        : "No code works now. Make a new one on the server.",
    );
  }

  return (
    // The fields and buttons move up above the keyboard, so Pair stays in reach while a code is typed.
    <KeyboardAvoidingView style={styles.screen} behavior="padding">
      <Text style={styles.title}>Pair with your omp app server</Text>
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
          <Button label="Ask a paired device" onPress={ask} disabled={origin === null || busy} />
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
            Allow this {DEVICE_NAME} on a paired device. It shows the same digits:
          </Text>
          <Text style={styles.digits} accessibilityLabel="Pairing digits">
            {step.digits}
          </Text>
          <ActivityIndicator color={colors.muted} />
          <Button label="Cancel" quiet onPress={() => setStep({ kind: "address" })} />
        </>
      ) : null}
      {step.kind === "code" ? (
        <>
          <Text style={styles.note}>
            Make a code on the server with omp-app pair, or in Settings → Devices.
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

function Button({
  label,
  onPress,
  disabled = false,
  quiet = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  quiet?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        quiet ? styles.quiet : styles.primary,
        (disabled || pressed) && styles.dim,
      ]}
    >
      <Text style={quiet ? styles.quietLabel : styles.primaryLabel}>{label}</Text>
    </Pressable>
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
  button: { borderRadius: 10, paddingVertical: 13, alignItems: "center" },
  primary: { backgroundColor: colors.accent },
  quiet: { backgroundColor: "transparent" },
  dim: { opacity: 0.5 },
  primaryLabel: { color: colors.onAccent, fontSize: 17, fontWeight: "600" },
  quietLabel: { color: colors.accent, fontSize: 17 },
  problem: { color: colors.danger, fontSize: 15 },
});
