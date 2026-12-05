import type { AppClient } from "@omp-app/client";
import { type SpeechRecording, type SpeechSettingsRead, SpeechToTextPort } from "@omp-app/contracts";
import { useAudioStream } from "expo-audio";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, { Line } from "react-native-svg";
import { follow } from "../../ui/src/follow";
import { Icon } from "./chrome";
import { colors } from "./theme";
import { NativeVoice, voiceFor, voiceUsable } from "./voice";

export function VoiceHost({ client }: { client: AppClient }) {
  const voice = voiceFor(client);
  const { stream } = useAudioStream({ sampleRate: 16_000, channels: 1, encoding: "float32", onBuffer: voice.take });
  useEffect(() => {
    voice.setStream(stream);
    return () => voice.setStream(null);
  }, [voice, stream]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") voice.stopped();
    });
    return () => sub.remove();
  }, [voice]);
  return null;
}

export function useSpeechSettings(client: AppClient): SpeechSettingsRead | null {
  const [read, setRead] = useState<SpeechSettingsRead | null>(null);
  useEffect(() => {
    const stop = follow(client.subscribe(SpeechToTextPort, "settingsChanged"), setRead);
    client.port(SpeechToTextPort).settings({}).then(setRead, () => undefined);
    return stop;
  }, [client]);
  return read;
}

export function MicButton({ client, owner, onText, onStart }: {
  client: AppClient;
  owner: string;
  onText: (text: string, send: boolean) => void;
  onStart?: () => void;
}) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  const usable = voiceUsable(useSpeechSettings(client));
  const [recent, setRecent] = useState(false);
  if (!usable) return null;
  const busy = snapshot.phase !== "idle" && snapshot.phase !== "error";
  return (
    <View style={styles.micGroup}>
      {!busy && <RecentButton onPress={() => setRecent(true)} />}
      <Pressable accessibilityRole="button" accessibilityLabel="Voice input" accessibilityState={{ disabled: busy }} disabled={busy}
        onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); onStart?.(); void voice.start(owner, onText); }}
        hitSlop={8} style={({ pressed }) => [styles.mic, pressed && styles.dim]}>
        <Icon name="mic" size={17} color={colors.text} />
      </Pressable>
      <RecentRecordings client={client} visible={recent} onClose={() => setRecent(false)} onInsert={(text) => onText(text, false)} />
    </View>
  );
}

function RecentButton({ onPress }: { onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel="Recent recordings" onPress={onPress} style={styles.recentLink}><Text style={styles.muted}>Recent</Text></Pressable>;
}

export function RecentRecordings({ client, visible, onClose, onInsert }: {
  client: AppClient;
  visible: boolean;
  onClose: () => void;
  onInsert?: (text: string) => void;
}) {
  const [recordings, setRecordings] = useState<readonly SpeechRecording[]>([]);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => client.port(SpeechToTextPort).list({}).then(({ recordings: rows }) => { setRecordings(rows); setError(null); }, () => setError("Could not load recent recordings."));
  useEffect(() => { if (visible) void refresh(); }, [visible, client]);
  const voice = voiceFor(client);
  return <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
    <View style={styles.modalBackdrop}><View style={styles.modal}>
      <View style={styles.modalHead}><Text style={styles.title}>Recent recordings</Text><Pressable accessibilityRole="button" accessibilityLabel="Close recent recordings" onPress={onClose}><Text style={styles.action}>Done</Text></Pressable></View>
      {error ? <Text style={styles.problem}>{error}</Text> : null}
      <ScrollView>
        {recordings.length === 0 && !error ? <Text style={styles.muted}>No recent recordings.</Text> : recordings.map((recording) => (
          <View key={recording.id} style={styles.recording}>
            <Text selectable style={styles.recordingText}>{recording.text || recording.pieces.map((part) => part.state === "failed" ? `Couldn't transcribe ${Math.round(part.ms / 1000)} s` : part.text ?? "…").join(" ")}</Text>
            <View style={styles.actions}>
              <Action label="Copy" onPress={() => void Clipboard.setStringAsync(recording.text)} />
              {onInsert ? <Action label="Put in the box" onPress={() => { onInsert(recording.text); onClose(); }} /> : null}
              <Action label="Delete" onPress={() => { void voice.deleteRecording(recording.id).then(refresh, () => setError("Could not delete the recording.")); }} />
            </View>
          </View>
        ))}
      </ScrollView>
    </View></View>
  </Modal>;
}


export function RecordingRow({ client, owner, onText }: { client: AppClient; owner: string; onText?: (text: string, send: boolean) => void }) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  const running = snapshot.phase === "recording";
  const elapsed = Math.floor(snapshot.ms / 1000);
  const time = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
  if (snapshot.owner !== owner || snapshot.phase === "idle") return null;
  const finish = (send: boolean, anyway = false) => void voice.done(send, anyway);
  return <View style={styles.wrap}>
    {snapshot.recording?.pieces.map((piece) => <View key={piece.index} style={styles.piece}>
      {piece.state === "failed" ? <Text style={styles.problem}>Couldn't transcribe {Math.round(piece.ms / 1000)} s</Text> : <Text style={styles.pieceText}>{piece.text ?? (piece.state === "done" ? "" : "…")}</Text>}
      {piece.state === "failed" ? <Action label="Retry" onPress={() => void voice.retry(piece.index)} /> : null}
    </View>)}
    {snapshot.phase === "starting" ? <Text style={styles.muted}>Starting the microphone…</Text> : null}
    {snapshot.phase === "paused" ? <Text style={styles.muted}>Paused: the microphone is off. Resume to go on in the same recording.</Text> : null}
    {snapshot.phase === "stopped" ? <Text style={styles.muted}>The microphone stopped (the phone locked, or another app took it). Resume to go on.</Text> : null}
    {snapshot.phase === "error" ? <View><Text style={styles.problem}>{snapshot.error ?? "The microphone could not start."}</Text><Action label="Settings" onPress={() => void voice.openSettings()} /><Action label="Try again" onPress={() => void voice.start(owner, onText ?? (() => undefined))} /></View> : null}
    {snapshot.phase === "review" ? <Text style={styles.muted}>A part couldn't be transcribed. Retry it, or press Done to use the rest: the part stays in Recent recordings with its audio.</Text> : null}
    {snapshot.phase === "finishing" ? <View style={styles.status}><ActivityIndicator size="small" color={colors.muted} /><Text style={styles.muted}>{snapshot.unsent > 0 ? `Sending the last ${snapshot.unsent} parts… they are saved on this device` : "Writing out the last part…"}</Text></View> : null}
    <View style={styles.row}>
      <Action label="Cancel: keep the recording in Recent recordings" disabled={snapshot.phase === "finishing"} onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); void voice.cancel(); }} />
      {running ? <Action label="Pause" onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); voice.pause(); }} /> : null}
      {snapshot.phase === "paused" || snapshot.phase === "stopped" ? <Action label="Resume" onPress={() => void voice.resume()} /> : null}
      <View style={styles.levelWrap}><LevelLine voice={voice} running={running} /></View>
      <Text accessibilityLabel={`Recording, ${time}`} style={styles.time}>{running ? "● " : ""}{time}</Text>
      {snapshot.phase === "error" ? null : <Action label="Done: put the text in the box" disabled={snapshot.phase === "finishing"} onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); finish(false, snapshot.phase === "review"); }} />}
      {snapshot.phase === "error" ? null : <Action label="Send now" disabled={snapshot.phase === "finishing"} onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); finish(true, snapshot.phase === "review"); }} />}
    </View>
  </View>;
}

function LevelLine({ voice, running }: { voice: NativeVoice; running: boolean }) {
  const [values, setValues] = useState<number[]>([]);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setValues((old) => [...old.slice(-48), voice.levelNow()]), 50);
    return () => clearInterval(timer);
  }, [voice, running]);
  const width = 160;
  const mid = 12;
  const step = width / Math.max(1, values.length);
  return <Svg width="100%" height={24} viewBox={`0 0 ${width} 24`}>
    <Line x1="0" x2={width} y1={mid} y2={mid} stroke={colors.border} strokeWidth={1} />
    {values.map((value, index) => <Line key={index} x1={(index + 0.5) * step} x2={(index + 0.5) * step} y1={mid - Math.max(1, value * 10)} y2={mid + Math.max(1, value * 10)} stroke={colors.text} strokeWidth={2.5} strokeLinecap="round" opacity={0.15 + 0.85 * (index / Math.max(1, values.length - 1))} />)}
  </Svg>;
}

const styles = StyleSheet.create({
  mic: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  micGroup: { flexDirection: "row", alignItems: "center", gap: 6 },
  recentLink: { paddingHorizontal: 4, paddingVertical: 8 },
  wrap: { gap: 6, paddingVertical: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  levelWrap: { minWidth: 45, flex: 1, height: 24 },
  time: { color: colors.text, fontSize: 14, fontVariant: ["tabular-nums"] },
  muted: { color: colors.muted, fontSize: 13 },
  problem: { color: colors.danger, fontSize: 13 },
  piece: { flexDirection: "row", alignItems: "center", gap: 6 },
  pieceText: { color: colors.text, fontSize: 14 },
  status: { flexDirection: "row", alignItems: "center", gap: 8 },
  actionButton: { paddingHorizontal: 7, paddingVertical: 8 },
  action: { color: colors.accent, fontSize: 13, textDecorationLine: "underline" },
  modalBackdrop: { flex: 1, backgroundColor: "#0008", justifyContent: "flex-end" },
  modal: { maxHeight: "80%", backgroundColor: colors.background, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, gap: 12 },
  modalHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { color: colors.text, fontSize: 18, fontWeight: "600" },
  recording: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingVertical: 10, gap: 7 },
  recordingText: { color: colors.text, fontSize: 14 },
  actions: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  dim: { opacity: 0.45 },
});

function Action({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.actionButton, disabled && styles.dim]}><Text style={styles.action}>{label}</Text></Pressable>;
}
