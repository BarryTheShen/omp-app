/**
 * Voice input's controls in the phone's boxes, as the web app's mic and recording bar: a mic in the box's bar when
 * voice input is on and has a transcription server (Settings → App → Voice input on the web), and while a recording is
 * the box's, a row over its bar: the time, the sound's level, ✕ to throw it away and ✓ to stop and have it written out.
 * Usable while omp works: the words go into the box, not straight to the chat.
 */
import type { AppClient } from "@omp-app/client";
import { type SpeechSettingsRead, SpeechToTextPort } from "@omp-app/contracts";
import { useAudioStream } from "expo-audio";
import * as Haptics from "expo-haptics";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { follow } from "../../ui/src/follow";
import { Icon } from "./chrome";
import { colors } from "./theme";
import { voiceFor, voiceUsable } from "./voice";

/** Holds the microphone's stream for the phone's voice session (`voice.ts`); mounted once, with the app. */
export function VoiceHost({ client }: { client: AppClient }) {
  const voice = voiceFor(client);
  const { stream } = useAudioStream({
    sampleRate: 16_000,
    channels: 1,
    encoding: "float32",
    onBuffer: voice.take,
  });
  useEffect(() => {
    voice.setStream(stream);
    return () => voice.setStream(null);
  }, [voice, stream]);
  return null;
}

/** Voice input's settings, followed (the mic, and Settings → App → Voice input). */
export function useSpeechSettings(client: AppClient): SpeechSettingsRead | null {
  const [read, setRead] = useState<SpeechSettingsRead | null>(null);
  useEffect(() => {
    const stop = follow(client.subscribe(SpeechToTextPort, "settingsChanged"), setRead);
    client
      .port(SpeechToTextPort)
      .settings({})
      .then(setRead, () => undefined);
    return stop;
  }, [client]);
  return read;
}

/** The mic in a box's bar; none while voice input is off. A recording another box holds dims it. */
export function MicButton({
  client,
  owner,
  onText,
  onStart,
}: {
  client: AppClient;
  /** Which box records (its words come back there). */
  owner: string;
  onText: (text: string) => void;
  /** The recording starts (the box puts its keyboard away). */
  onStart?: () => void;
}) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  const usable = voiceUsable(useSpeechSettings(client));
  if (!usable) return null;
  const busy = snapshot.phase === "recording" || snapshot.phase === "writing";
  if (busy && snapshot.owner === owner) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Voice input"
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onStart?.();
        void voice.start(owner, onText);
      }}
      hitSlop={8}
      style={({ pressed }) => [styles.mic, (pressed || busy) && styles.dim]}
    >
      <Icon name="mic" size={17} color={colors.text} />
    </Pressable>
  );
}

/** The level bars: the middle one moves most. */
const BARS = [
  { id: "a", gain: 0.9 },
  { id: "b", gain: 1.15 },
  { id: "c", gain: 1.4 },
  { id: "d", gain: 1.15 },
  { id: "e", gain: 0.9 },
] as const;

/** The recording's row over the box's bar, while the recording is this box's. */
export function RecordingRow({ client, owner }: { client: AppClient; owner: string }) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  if (snapshot.owner !== owner || snapshot.phase === "idle") return null;
  if (snapshot.phase === "failed")
    return (
      <Pressable accessibilityRole="button" onPress={() => voice.dismiss()} style={styles.row}>
        <Text style={styles.problem}>{snapshot.problem} (tap to close)</Text>
      </Pressable>
    );
  if (snapshot.phase === "writing")
    return (
      <View style={styles.row} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={colors.muted} />
        <Text style={styles.muted}>Writing it out…</Text>
      </View>
    );
  const seconds = Math.floor(snapshot.ms / 1000);
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Throw the recording away"
        onPress={() => voice.cancel()}
        hitSlop={8}
        style={styles.round}
      >
        <Icon name="xmark" size={13} color={colors.text} />
      </Pressable>
      <View style={styles.dot} />
      <Text style={styles.time} accessibilityLabel={`Recording, ${time}`}>
        {time}
      </Text>
      <View style={styles.bars} accessibilityElementsHidden importantForAccessibility="no">
        {BARS.map((bar) => (
          <View
            key={bar.id}
            style={[
              styles.bar,
              { height: 4 + Math.round(18 * Math.min(1, snapshot.level * bar.gain)) },
            ]}
          />
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Stop and write it out"
        onPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          void voice.stop();
        }}
        hitSlop={8}
        style={[styles.round, styles.stop]}
      >
        <Icon name="checkmark" size={14} color={colors.onAccent} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  mic: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.4 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 36, paddingVertical: 2 },
  round: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  stop: { backgroundColor: colors.accent, marginLeft: "auto" },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.danger },
  time: { color: colors.text, fontSize: 15, fontVariant: ["tabular-nums"] },
  bars: { flexDirection: "row", alignItems: "center", gap: 3, height: 24 },
  bar: { width: 3, borderRadius: 2, backgroundColor: colors.text },
  muted: { color: colors.muted, fontSize: 14 },
  problem: { color: colors.danger, fontSize: 13 },
});
