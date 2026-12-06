import type { AppClient } from "@omp-app/client";
import {
  type SpeechRecording,
  type SpeechSettingsRead,
  SpeechToTextPort,
} from "@omp-app/contracts";
import { useAudioStream } from "expo-audio";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import Svg, { Rect } from "react-native-svg";
import { follow } from "../../ui/src/follow";
import { Icon, type IconName } from "./chrome";
import { colors, translucent } from "./theme";
import { type NativeVoice, voiceFor, voiceUsable } from "./voice";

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
    client
      .port(SpeechToTextPort)
      .settings({})
      .then(setRead, () => undefined);
    return stop;
  }, [client]);
  return read;
}

/** The microphone beside the box while voice input is on; Recent recordings are in ＋'s panel. */
export function MicButton({
  client,
  owner,
  onText,
  onStart,
  style,
}: {
  client: AppClient;
  owner: string;
  onText: (text: string, send: boolean) => void;
  onStart?: () => void;
  /** The key's shape where the box draws its keys alike (the main box's end key); else a plain round mic. */
  style?: StyleProp<ViewStyle>;
}) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  const usable = voiceUsable(useSpeechSettings(client));
  if (!usable) return null;
  const busy = snapshot.phase !== "idle" && snapshot.phase !== "error";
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
      style={({ pressed }) => [style ?? styles.mic, pressed && styles.dim]}
    >
      <Icon name="mic" size={17} color={colors.text} />
    </Pressable>
  );
}

function when(startedAt: number): string {
  return new Date(startedAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function recordedLength(recording: SpeechRecording): string {
  const seconds = Math.round(recording.pieces.reduce((sum, piece) => sum + piece.ms, 0) / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/**
 * Recent recordings, as the earlier app's (the web's `RecentRecordings`): each a card with when, how long and what is
 * still being written or failed, its text, and Insert (into the box), Copy, Retry for parts not transcribed, and Delete
 * (asked again: "Delete it?").
 */
export function RecentRecordings({
  client,
  visible,
  onClose,
  onInsert,
}: {
  client: AppClient;
  visible: boolean;
  onClose: () => void;
  onInsert?: (text: string) => void;
}) {
  const [recordings, setRecordings] = useState<readonly SpeechRecording[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  // Read again on each opening and after each change (`refresh`).
  const [reads, setReads] = useState(0);
  const refresh = () => setReads((n) => n + 1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `reads` asks for a fresh list after a change.
  useEffect(() => {
    if (!visible) {
      setDeleting(null);
      return;
    }
    let live = true;
    client
      .port(SpeechToTextPort)
      .list({})
      .then(
        ({ recordings: rows }) => {
          if (!live) return;
          setRecordings(rows);
          setError(null);
        },
        () => live && setError("Could not load recent recordings."),
      );
    return () => {
      live = false;
    };
  }, [visible, client, reads]);
  const voice = voiceFor(client);
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.sheet}>
        <View style={styles.modalHead}>
          <Text style={styles.title}>Recent recordings</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close recent recordings"
            onPress={onClose}
            hitSlop={10}
          >
            <Text style={styles.done}>Done</Text>
          </Pressable>
        </View>
        <Text style={styles.description}>
          What you said, kept on the server with its audio. A part that couldn't be transcribed
          keeps its audio for Retry.
        </Text>
        {error ? <Text style={styles.problem}>{error}</Text> : null}
        <ScrollView contentContainerStyle={styles.list}>
          {recordings.length === 0 && !error ? (
            <Text style={styles.empty}>No recordings yet.</Text>
          ) : (
            recordings.map((recording) => {
              const failed = recording.pieces.filter((piece) => piece.state === "failed");
              const writing = recording.pieces.filter(
                (piece) => piece.state === "stored" || piece.state === "transcribing",
              ).length;
              const noText = recording.text === "";
              return (
                <View key={recording.id} style={styles.card}>
                  <Text style={styles.meta}>
                    {when(recording.startedAt)} · {recordedLength(recording)}
                    {writing > 0 ? ` · writing out ${writing}…` : ""}
                    {failed.length > 0 ? (
                      <Text
                        style={styles.metaBad}
                      >{` · ${failed.length} ${failed.length === 1 ? "part" : "parts"} not transcribed`}</Text>
                    ) : null}
                  </Text>
                  <Text selectable style={[styles.recordingText, noText && styles.noText]}>
                    {noText ? "No text yet." : recording.text}
                  </Text>
                  <View style={styles.actions}>
                    {onInsert ? (
                      <SmallButton
                        label="Insert"
                        icon="return"
                        kind="primary"
                        disabled={noText}
                        onPress={() => {
                          onInsert(recording.text);
                          onClose();
                        }}
                      />
                    ) : null}
                    <SmallButton
                      label="Copy"
                      icon="doc.on.doc"
                      kind="outline"
                      disabled={noText}
                      onPress={() => void Clipboard.setStringAsync(recording.text)}
                    />
                    {failed.length > 0 ? (
                      <SmallButton
                        label="Retry"
                        icon="arrow.counterclockwise"
                        kind="outline"
                        onPress={() => {
                          for (const piece of failed)
                            void client
                              .port(SpeechToTextPort)
                              .retry({ recordingId: recording.id, index: piece.index })
                              .then(refresh, () => undefined);
                        }}
                      />
                    ) : null}
                    <View style={styles.grow} />
                    <SmallButton
                      label={deleting === recording.id ? "Delete it?" : "Delete"}
                      icon="trash"
                      kind="ghost"
                      onPress={() => {
                        if (deleting !== recording.id) {
                          setDeleting(recording.id);
                          return;
                        }
                        setDeleting(null);
                        void voice
                          .deleteRecording(recording.id)
                          .then(refresh, () => setError("Could not delete the recording."));
                      }}
                    />
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

/** A small button as the web's `Button size="sm"`: its icon and words; primary (the accent), outline or ghost. */
function SmallButton({
  label,
  icon,
  kind,
  onPress,
  disabled = false,
}: {
  label: string;
  icon: IconName;
  kind: "primary" | "outline" | "ghost";
  onPress: () => void;
  disabled?: boolean;
}) {
  const ink = kind === "primary" ? colors.onAccent : kind === "ghost" ? colors.muted : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.small,
        kind === "primary" && styles.smallPrimary,
        kind === "outline" && styles.outline,
        disabled && styles.dim,
        pressed && styles.pressed,
      ]}
    >
      <Icon name={icon} size={14} color={ink} />
      <Text style={[styles.smallText, { color: ink }]}>{label}</Text>
    </Pressable>
  );
}

/** Whether `owner`'s box is recording now: the box shows the recording bar in its place (`RecordingBar`). */
export function useRecordingHere(client: AppClient, owner: string): boolean {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  return snapshot.owner === owner && snapshot.phase !== "idle";
}

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * The message box while recording, as the earlier app's (the web's `RecordingBar` on a phone): it takes the box's place.
 * Above, each part's text as it comes ("Listening…" before the first), and what is going on in a line under it; below,
 * one row: ✕ Cancel, Pause (Resume once paused or stopped), the sliding level line and the timer with iOS's red dot, ✓
 * Done and, last and highlighted, ↑ Send now. The long words are the buttons' names for VoiceOver, never shown.
 */
export function RecordingBar({
  client,
  owner,
  onText,
}: {
  client: AppClient;
  owner: string;
  onText?: (text: string, send: boolean) => void;
}) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  const [sendAfter, setSendAfter] = useState(false);
  if (snapshot.owner !== owner || snapshot.phase === "idle") return null;
  const running = snapshot.phase === "recording";
  const paused = snapshot.phase === "paused";
  const stopped = snapshot.phase === "stopped";
  const finishing = snapshot.phase === "finishing";
  const failed = snapshot.phase === "error";
  // A part heard as silence has no words: it shows nothing, so "Listening…" or the status stays until words come.
  const pieces = (snapshot.recording?.pieces ?? []).filter(
    (piece) => !(piece.state === "done" && piece.text === ""),
  );
  const status =
    snapshot.phase === "starting"
      ? "Starting the microphone…"
      : paused
        ? "Paused: the microphone is off. Resume to go on in the same recording."
        : stopped
          ? "The microphone stopped (the phone locked, or another app took it). Resume to go on."
          : failed
            ? (snapshot.error ?? "The microphone could not start.")
            : finishing
              ? snapshot.unsent > 0
                ? `Sending the last ${snapshot.unsent === 1 ? "part" : `${snapshot.unsent} parts`}… they are saved on this device`
                : "Writing out the last part…"
              : snapshot.phase === "review"
                ? "A part couldn't be transcribed. Retry it, or press Done to use the rest: the part stays in Recent recordings with its audio."
                : snapshot.unsent > 1
                  ? `${snapshot.unsent} parts saved on this device; they go when the connection is back`
                  : null;
  const tap = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  const finish = (send: boolean) => {
    if (finishing) return;
    tap();
    setSendAfter(send);
    // In review a part failed and was shown: Done now takes the rest (the part stays in Recent recordings).
    void voice.done(send, snapshot.phase === "review");
  };
  const pauseOrResume = () => {
    tap();
    if (running) voice.pause();
    else if (paused || stopped) void voice.resume();
  };
  return (
    <View accessibilityLabel="Voice input" style={styles.bar}>
      <ScrollView style={styles.textArea} contentContainerStyle={styles.textInner}>
        {pieces.length === 0 ? (
          <Text style={styles.placeholder}>
            {running ? "Listening… the text comes in as you pause." : (status ?? " ")}
          </Text>
        ) : (
          <Text style={styles.spoken}>
            {pieces.map((piece) =>
              piece.state === "done" ? (
                piece.text === "" ? null : (
                  <Text key={piece.index}>{piece.text} </Text>
                )
              ) : piece.state === "failed" ? (
                <Text key={piece.index} style={styles.failedPart}>
                  {` Couldn't transcribe ${Math.round(piece.ms / 1000)} s · `}
                  <Text
                    style={styles.retry}
                    onPress={() => void voice.retry(piece.index)}
                    accessibilityRole="button"
                  >
                    Retry
                  </Text>{" "}
                </Text>
              ) : (
                <Text
                  key={piece.index}
                  style={styles.waitingPart}
                  accessibilityLabel="being transcribed"
                >
                  …{" "}
                </Text>
              ),
            )}
            {running ? <Text style={styles.waitingPart}>…</Text> : null}
          </Text>
        )}
      </ScrollView>
      {status !== null && pieces.length > 0 ? (
        <Text accessibilityRole="text" style={[styles.status, failed && styles.statusBad]}>
          {status}
        </Text>
      ) : null}
      <View style={styles.row}>
        <RoundButton
          label="Cancel: keep the recording in Recent recordings"
          icon="xmark"
          kind="ghost"
          disabled={finishing}
          onPress={() => {
            tap();
            void voice.cancel();
          }}
        />
        <View style={styles.middle}>
          {running ? (
            <RoundButton label="Pause" icon="pause" kind="ghost" onPress={pauseOrResume} />
          ) : null}
          {paused || stopped ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Resume"
              onPress={pauseOrResume}
              style={({ pressed }) => [styles.resume, pressed && styles.pressed]}
            >
              <Icon name="mic" size={15} color={colors.text} />
              <Text style={styles.resumeText}>Resume</Text>
            </Pressable>
          ) : failed ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Try again"
              onPress={() => void voice.start(owner, onText ?? (() => undefined))}
              style={({ pressed }) => [styles.resume, pressed && styles.pressed]}
            >
              <Icon name="mic" size={15} color={colors.text} />
              <Text style={styles.resumeText}>Try again</Text>
            </Pressable>
          ) : (
            <View style={styles.levelWrap}>
              <LevelLine voice={voice} running={running} />
            </View>
          )}
          <View accessibilityLabel={`Recorded ${clock(snapshot.ms)}`} style={styles.time}>
            {running ? <View style={styles.dot} /> : null}
            <Text style={styles.timeText}>{clock(snapshot.ms)}</Text>
          </View>
        </View>
        <RoundButton
          label="Done: put the text in the box"
          icon="checkmark"
          kind="outline"
          busy={finishing && !sendAfter}
          disabled={finishing || failed}
          onPress={() => finish(false)}
        />
        <RoundButton
          label="Send now"
          icon="arrow.up"
          kind="send"
          busy={finishing && sendAfter}
          disabled={finishing || failed}
          onPress={() => finish(true)}
        />
      </View>
    </View>
  );
}

/** A recording bar button: 44 pt (Send 56, round, in the accent), its icon only, its words for VoiceOver. */
function RoundButton({
  label,
  icon,
  kind,
  onPress,
  disabled = false,
  busy = false,
}: {
  label: string;
  icon: IconName;
  kind: "ghost" | "outline" | "send";
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  const send = kind === "send";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        send ? styles.send : styles.square,
        kind === "outline" && styles.outline,
        disabled && !busy && styles.dim,
        pressed && styles.pressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={send ? colors.onAccent : colors.text} />
      ) : (
        <Icon
          name={icon}
          size={send ? 20 : 17}
          color={send ? colors.onAccent : kind === "ghost" ? colors.muted : colors.text}
        />
      )}
    </Pressable>
  );
}

/** The level line's bars: their width and the space between, in points, and how fast they slide left (the web's). */
const BAR = 2.5;
const STEP = 5;
const SLIDE_PER_S = 42;
/** How fast a bar's height follows the voice: up at once, down slowly, as iOS's recording lines do (seconds). */
const RISE_S = 0.03;
const FALL_S = 0.16;
/** Frames drawn per second while the microphone runs. */
const FPS = 30;

/**
 * The level line, as the web's and iOS's own: thin round bars growing out of a middle line, newest at the right,
 * sliding left and fading out over the left third; still and greyed while the microphone is off.
 */
function LevelLine({ voice, running }: { voice: NativeVoice; running: boolean }) {
  const [width, setWidth] = useState(0);
  const [, setFrame] = useState(0);
  // The heights drawn so far, kept across Pause and Resume, and the newest one growing in.
  const bars = useRef<number[]>([]);
  const envelope = useRef(0);
  const slid = useRef(0);
  useEffect(() => {
    if (!running || width === 0) return;
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const seconds = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const target = voice.levelNow();
      const pace = target > envelope.current ? RISE_S : FALL_S;
      envelope.current += (target - envelope.current) * (1 - Math.exp(-seconds / pace));
      slid.current += SLIDE_PER_S * seconds;
      while (slid.current >= STEP) {
        slid.current -= STEP;
        bars.current.push(envelope.current);
      }
      const room = Math.ceil(width / STEP) + 2;
      if (bars.current.length > room) bars.current.splice(0, bars.current.length - room);
      setFrame((n) => n + 1);
    }, 1000 / FPS);
    return () => clearInterval(timer);
  }, [voice, running, width]);
  const height = 28;
  const heights = running ? [...bars.current, envelope.current] : bars.current;
  const fade = width * 0.3;
  return (
    <View
      style={styles.levelLine}
      onLayout={({ nativeEvent }) => setWidth(Math.round(nativeEvent.layout.width))}
    >
      {width === 0 ? null : (
        <Svg width={width} height={height}>
          {heights.map((value, at) => {
            const x = width - BAR - (heights.length - 1 - at) * STEP - (running ? slid.current : 0);
            if (x < -BAR) return null;
            const h = Math.max(BAR, value * height * 0.94);
            return (
              <Rect
                // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its place from the right, which slides.
                key={heights.length - at}
                x={x}
                y={(height - h) / 2}
                width={BAR}
                height={h}
                rx={BAR / 2}
                fill={running ? colors.text : colors.muted}
                opacity={Math.max(0, Math.min(1, x / fade))}
              />
            );
          })}
        </Svg>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  mic: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  bar: { minWidth: 0 },
  textArea: { maxHeight: 320, flexGrow: 0 },
  textInner: { paddingHorizontal: 14, paddingTop: 12 },
  placeholder: { color: colors.muted, fontSize: 16, lineHeight: 24 },
  spoken: { color: colors.text, fontSize: 16, lineHeight: 24 },
  waitingPart: { color: colors.muted },
  failedPart: { color: colors.danger, fontSize: 13 },
  retry: { color: colors.danger, fontSize: 13, textDecorationLine: "underline" },
  status: { color: colors.muted, fontSize: 12, paddingHorizontal: 14, paddingTop: 4 },
  statusBad: { color: colors.danger },
  row: { flexDirection: "row", alignItems: "center", gap: 8, padding: 3, paddingTop: 8 },
  middle: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
  levelWrap: { flex: 1, minWidth: 0, height: 28 },
  levelLine: { flex: 1, height: 28 },
  time: { flexDirection: "row", alignItems: "center", gap: 6 },
  timeText: { color: colors.muted, fontSize: 12, fontVariant: ["tabular-nums"] },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#ef4444" },
  square: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  outline: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: translucent(colors.text, 0.05),
  },
  send: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
  resume: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: translucent(colors.text, 0.05),
  },
  resumeText: { color: colors.text, fontSize: 14, fontWeight: "500" },
  pressed: { opacity: 0.6 },
  problem: { color: colors.danger, fontSize: 13 },
  sheet: { flex: 1, backgroundColor: colors.background },
  modalHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  title: { color: colors.text, fontSize: 17, fontWeight: "600" },
  done: { color: colors.accent, fontSize: 17, fontWeight: "600" },
  description: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 12,
  },
  list: { gap: 12, paddingHorizontal: 16, paddingBottom: 40 },
  empty: { color: colors.muted, fontSize: 14, textAlign: "center", paddingVertical: 24 },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
    gap: 6,
  },
  meta: { color: colors.muted, fontSize: 12 },
  metaBad: { color: colors.danger },
  recordingText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  noText: { color: colors.muted },
  actions: { flexDirection: "row", gap: 6, flexWrap: "wrap", alignItems: "center", paddingTop: 2 },
  grow: { flex: 1 },
  small: {
    height: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  smallPrimary: { backgroundColor: colors.accent },
  smallText: { fontSize: 13, fontWeight: "500" },
  dim: { opacity: 0.45 },
});
