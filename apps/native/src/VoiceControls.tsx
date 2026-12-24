import type { AppClient } from "@omp-app/client";
import { type SpeechRecording, SpeechToTextPort } from "@omp-app/contracts";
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
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";
import Svg, { Rect } from "react-native-svg";
import { follow } from "../../ui/src/follow";
import { useVoiceSettings } from "../../ui/src/voice/settings";
import { Icon, type IconName } from "./chrome";
import { colors, translucent } from "./theme";
import { type NativeVoice, recordsFor, type VoiceOwner, voiceFor, voiceUsable } from "./voice";
import { voicePlayerFor } from "./voicePlayer";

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

/** The microphone beside the box while voice input is on; Recent recordings are in ＋'s panel. */
export function MicButton({
  client,
  owner,
  onText,
  onStart,
  style,
}: {
  client: AppClient;
  owner: VoiceOwner;
  onText: (text: string, send: boolean) => void;
  onStart?: () => void;
  /** The key's shape where the box draws its keys alike (the main box's end key); else a plain round mic. */
  style?: StyleProp<ViewStyle>;
}) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  const usable = voiceUsable(useVoiceSettings(client));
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
 * still being written or failed, its text, and Insert (into the box), Copy, Play, Retry for parts not transcribed, and
 * Delete (asked again: "Delete it?"). It follows what another device records or deletes meanwhile.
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
  /** Null until the server gave them. */
  const [kept, setRecordings] = useState<readonly SpeechRecording[] | null>(null);
  const recordings = kept ?? [];
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const player = voicePlayerFor(client);
  const playing = useSyncExternalStore(player.subscribe, player.getSnapshot);
  useEffect(() => {
    if (!visible) return;
    const read = (): void => {
      client
        .port(SpeechToTextPort)
        .list({})
        .then(
          ({ recordings: rows }) => {
            setRecordings(rows);
            setError(null);
          },
          () => setError("Could not load recent recordings."),
        );
    };
    read();
    const stops = [
      follow(client.subscribe(SpeechToTextPort, "recording"), (recording) =>
        setRecordings((before) =>
          before === null
            ? before
            : before.some((each) => each.id === recording.id)
              ? before.map((each) => (each.id === recording.id ? recording : each))
              : [recording, ...before],
        ),
      ),
      follow(client.subscribe(SpeechToTextPort, "removed"), ({ recordingId }) =>
        setRecordings((before) => before?.filter((each) => each.id !== recordingId) ?? null),
      ),
      client.onOutage(read),
    ];
    return () => {
      for (const stop of stops) stop();
      setDeleting(null);
      // Nothing is on the screen any more to stop it with.
      player.stop();
    };
  }, [visible, client, player]);
  useEffect(() => {
    if (kept !== null) player.keepOnly(new Set(kept.map(({ id }) => id)));
  }, [kept, player]);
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
                  {playing.problem?.id === recording.id ? (
                    <Text accessibilityLiveRegion="polite" style={styles.problem}>
                      The audio could not be played: {playing.problem.words}
                    </Text>
                  ) : null}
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
                    <SmallButton
                      label={playing.id === recording.id ? "Stop" : "Play"}
                      icon={playing.id === recording.id ? "pause" : "play"}
                      kind="outline"
                      busy={playing.id === recording.id && playing.fetching}
                      disabled={recording.pieces.length === 0}
                      onPress={() => {
                        if (playing.id === recording.id) player.stop();
                        else {
                          // The microphone would hear it: its recording waits, and goes on at a tap.
                          voice.pause();
                          player.play(recording);
                        }
                      }}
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
                              .catch(() => undefined);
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
                          .catch(() => setError("Could not delete the recording."));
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
  busy = false,
}: {
  label: string;
  icon: IconName;
  kind: "primary" | "outline" | "ghost";
  onPress: () => void;
  disabled?: boolean;
  /** A wheel in the icon's place. */
  busy?: boolean;
}) {
  const ink = kind === "primary" ? colors.onAccent : kind === "ghost" ? colors.muted : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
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
      {busy ? (
        <ActivityIndicator size={14} color={ink} />
      ) : (
        <Icon name={icon} size={14} color={ink} />
      )}
      <Text style={[styles.smallText, { color: ink }]}>{label}</Text>
    </Pressable>
  );
}

/** Whether `owner`'s box is recording now: the box shows the recording's line and keys (`RecordingLine`, `RecordingKeys`). */
export function useRecordingHere(client: AppClient, owner: VoiceOwner): boolean {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  return recordsFor(snapshot, owner);
}

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

type Snapshot = ReturnType<NativeVoice["getSnapshot"]>;

/** What is going on, in the web's words, when there is something to say. */
function statusOf(snapshot: Snapshot): string | null {
  switch (snapshot.phase) {
    case "starting":
      return "Starting the microphone…";
    case "paused":
      return "Paused: the microphone is off. Resume to go on in the same recording.";
    case "stopped":
      return "The microphone stopped (the phone locked, or another app took it). Resume to go on.";
    case "error":
      return snapshot.error ?? "The microphone could not start.";
    case "finishing":
      return snapshot.unsent > 0
        ? `Sending the last ${snapshot.unsent === 1 ? "part" : `${snapshot.unsent} parts`}… they are saved on this device`
        : "Writing out the last part…";
    case "review":
      return "A part couldn't be transcribed. Retry it, or press Done to use the rest: the part stays in Recent recordings with its audio.";
    default:
      return snapshot.unsent > 1
        ? `${snapshot.unsent} parts saved on this device; they go when the connection is back`
        : null;
  }
}

/** The recording's parts with words or still being written: a part heard as silence shows nothing. */
function partsOf(snapshot: Snapshot) {
  return (snapshot.recording?.pieces ?? []).filter(
    (piece) => !(piece.state === "done" && piece.text === ""),
  );
}

/** The words heard so far, as one text. */
function wordsOf(snapshot: Snapshot): string {
  return partsOf(snapshot)
    .flatMap((piece) => (piece.state === "done" && piece.text ? [piece.text] : []))
    .join(" ");
}

/**
 * The box's text area while it records: the words heard so far, their newest end in view, or "Listening…" before the
 * first. It fills the place the typed text had, at its height, so the box keeps its size and does not move, not
 * even for voice; the whole recording shows in `VoicePanel`.
 */
export function RecordingLine({
  client,
  owner,
  textStyle,
}: {
  client: AppClient;
  owner: VoiceOwner;
  textStyle: StyleProp<TextStyle>;
}) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  if (!recordsFor(snapshot, owner)) return null;
  const words = wordsOf(snapshot);
  return (
    <View style={styles.line} accessibilityLabel={words === "" ? "Voice input" : `Heard: ${words}`}>
      <Text style={[textStyle, words === "" && styles.lineQuiet]}>
        {words !== ""
          ? words
          : snapshot.phase === "recording"
            ? "Listening…"
            : snapshot.phase === "paused"
              ? "Paused"
              : snapshot.phase === "stopped"
                ? "Stopped: Resume to go on"
                : snapshot.phase === "error"
                  ? "The microphone could not start"
                  : "Writing it out…"}
      </Text>
    </View>
  );
}

/**
 * The box's keys while it records, in the places and sizes of its usual keys, so the box keeps its height: ✕ Cancel,
 * Pause (Resume once paused or stopped, Try again after a failure), the red dot and the timer, ✓ Done and, last and in
 * the accent, ↑ Send now. Their long words are VoiceOver's, never shown. `keyStyle` is the box's key shape.
 */
export function RecordingKeys({
  client,
  owner,
  onText,
  keyStyle,
}: {
  client: AppClient;
  owner: VoiceOwner;
  onText?: (text: string, send: boolean) => void;
  keyStyle: StyleProp<ViewStyle>;
}) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  const [sendAfter, setSendAfter] = useState(false);
  if (!recordsFor(snapshot, owner)) return null;
  const running = snapshot.phase === "recording";
  const paused = snapshot.phase === "paused";
  const stopped = snapshot.phase === "stopped";
  const finishing = snapshot.phase === "finishing";
  const failed = snapshot.phase === "error";
  const tap = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  const finish = (send: boolean) => {
    if (finishing) return;
    tap();
    setSendAfter(send);
    // In review a part failed and was shown: Done now takes the rest (the part stays in Recent recordings).
    void voice.done(send, snapshot.phase === "review");
  };
  return (
    <>
      <Key
        label="Cancel: keep the recording in Recent recordings"
        icon="xmark"
        style={[keyStyle, styles.keyOutline]}
        disabled={finishing}
        onPress={() => {
          tap();
          void voice.cancel();
        }}
      />
      {failed ? (
        <Key
          label="Try again"
          icon="arrow.clockwise"
          style={[keyStyle, styles.keyQuiet]}
          onPress={() => void voice.start(owner, onText ?? (() => undefined))}
        />
      ) : (
        <Key
          label={running ? "Pause" : "Resume"}
          icon={running ? "pause.fill" : "mic.fill"}
          style={[keyStyle, styles.keyQuiet]}
          disabled={!(running || paused || stopped)}
          onPress={() => {
            tap();
            if (running) voice.pause();
            else void voice.resume();
          }}
        />
      )}
      <View accessibilityLabel={`Recorded ${clock(snapshot.ms)}`} style={styles.keysTime}>
        {running ? <View style={styles.dot} /> : null}
        <Text style={styles.timeText}>{clock(snapshot.ms)}</Text>
      </View>
      <Key
        label="Done: put the text in the box"
        icon="checkmark"
        style={[keyStyle, styles.keyQuiet]}
        busy={finishing && !sendAfter}
        disabled={finishing || failed}
        onPress={() => finish(false)}
      />
      <Key
        label="Send now"
        icon="arrow.up"
        style={[keyStyle, styles.keySend]}
        ink={colors.onAccent}
        busy={finishing && sendAfter}
        disabled={finishing || failed}
        onPress={() => finish(true)}
      />
    </>
  );
}

function Key({
  label,
  icon,
  style,
  onPress,
  ink = colors.text,
  disabled = false,
  busy = false,
}: {
  label: string;
  icon: IconName;
  style: StyleProp<ViewStyle>;
  onPress: () => void;
  ink?: string;
  disabled?: boolean;
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [style, disabled && !busy && styles.dim, pressed && styles.pressed]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={ink} />
      ) : (
        <Icon name={icon} size={14} color={ink} />
      )}
    </Pressable>
  );
}

/**
 * Above every other box while one records: where the recording is for, ✕ Cancel and ✓ Done, which puts its words into
 * that box. Another chat's box showed the recording as its own, and its Send now sent the words into the chat it was
 * begun in.
 */
export function RecordingElsewhere({ client, owner }: { client: AppClient; owner: VoiceOwner }) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  if (snapshot.phase === "idle" || snapshot.owner === null || recordsFor(snapshot, owner))
    return null;
  const finishing = snapshot.phase === "finishing";
  return (
    <View style={styles.elsewhere}>
      {snapshot.phase === "recording" ? <View style={styles.dot} /> : null}
      <Text style={styles.elsewhereWords} numberOfLines={1}>
        {finishing ? "Writing it out for" : "Recording in"} {snapshot.owner.title}
      </Text>
      <Text style={styles.timeText}>{clock(snapshot.ms)}</Text>
      <Key
        label="Cancel: keep the recording in Recent recordings"
        icon="xmark"
        style={styles.elsewhereKey}
        disabled={finishing}
        onPress={() => void voice.cancel()}
      />
      <Key
        label={`Done: put the text in the box of ${snapshot.owner.title}`}
        icon="checkmark"
        style={styles.elsewhereKey}
        busy={finishing}
        disabled={finishing || snapshot.phase === "error"}
        onPress={() => void voice.done(false, snapshot.phase === "review")}
      />
    </View>
  );
}

/**
 * Above a chat's box: iOS or a crash ended the app in the middle of a recording. It is saved and sent by itself at the
 * next start, and nothing said so: the person took the words for lost. ✓ puts its text in the box.
 */
export function RecoveredRecording({
  client,
  onText,
}: {
  client: AppClient;
  onText: (text: string) => void;
}) {
  const voice = voiceFor(client);
  const { recovered, phase } = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  const [writing, setWriting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (recovered.length === 0 || phase !== "idle") return null;
  const take = () => {
    setWriting(true);
    setProblem(null);
    voice
      .recoveredText()
      .then(onText, (failure: unknown) =>
        setProblem(failure instanceof Error ? failure.message : String(failure)),
      )
      .finally(() => setWriting(false));
  };
  return (
    <View style={styles.elsewhere}>
      <Text style={styles.elsewhereWords} numberOfLines={2}>
        {problem ?? "The app was closed while you recorded. What you said is saved."}
      </Text>
      <Key
        label="Close: it stays in Recent recordings"
        icon="xmark"
        style={styles.elsewhereKey}
        disabled={writing}
        onPress={() => voice.dismissRecovered()}
      />
      <Key
        label="Put its text in the message box"
        icon="checkmark"
        style={styles.elsewhereKey}
        busy={writing}
        disabled={writing}
        onPress={take}
      />
    </View>
  );
}

/**
 * The big voice display, in the keyboard's place under the box while it records: the level line drawn large, the
 * timer, what is going on, and every word heard so far, with Retry for a part that could not be written out.
 */
export function VoicePanel({ client, owner }: { client: AppClient; owner: VoiceOwner }) {
  const voice = voiceFor(client);
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot);
  if (!recordsFor(snapshot, owner)) return null;
  const running = snapshot.phase === "recording";
  const status = statusOf(snapshot);
  const parts = partsOf(snapshot);
  return (
    <ScrollView style={styles.panel} contentContainerStyle={styles.panelInner}>
      <View style={styles.panelHead}>
        {running ? <View style={styles.dotBig} /> : null}
        <Text style={styles.panelTime}>{clock(snapshot.ms)}</Text>
      </View>
      <View style={styles.panelLevel}>
        <LevelLine voice={voice} running={running} height={96} />
      </View>
      <Text style={[styles.panelStatus, snapshot.phase === "error" && styles.statusBad]}>
        {status ?? (running ? "Listening… the text comes in as you pause." : " ")}
      </Text>
      {parts.length === 0 ? null : (
        <Text style={styles.spoken}>
          {parts.map((piece) =>
            piece.state === "done" ? (
              <Text key={piece.index}>{piece.text} </Text>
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
        </Text>
      )}
    </ScrollView>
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
function LevelLine({
  voice,
  running,
  height = 28,
}: {
  voice: NativeVoice;
  running: boolean;
  height?: number;
}) {
  // Drawn large, the bars are wider too, so the line keeps iOS's proportions.
  const bar = height > 40 ? BAR * 1.6 : BAR;
  const step = height > 40 ? STEP * 1.6 : STEP;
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
      while (slid.current >= step) {
        slid.current -= step;
        bars.current.push(envelope.current);
      }
      const room = Math.ceil(width / step) + 2;
      if (bars.current.length > room) bars.current.splice(0, bars.current.length - room);
      setFrame((n) => n + 1);
    }, 1000 / FPS);
    return () => clearInterval(timer);
  }, [voice, running, width, step]);
  const heights = running ? [...bars.current, envelope.current] : bars.current;
  const fade = width * 0.3;
  return (
    <View
      style={[styles.levelLine, { height }]}
      onLayout={({ nativeEvent }) => setWidth(Math.round(nativeEvent.layout.width))}
    >
      {width === 0 ? null : (
        <Svg width={width} height={height}>
          {heights.map((value, at) => {
            const x = width - bar - (heights.length - 1 - at) * step - (running ? slid.current : 0);
            if (x < -bar) return null;
            const h = Math.max(bar, value * height * 0.94);
            return (
              <Rect
                // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its place from the right, which slides.
                key={heights.length - at}
                x={x}
                y={(height - h) / 2}
                width={bar}
                height={h}
                rx={bar / 2}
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
  elsewhere: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 36,
    paddingLeft: 12,
    paddingRight: 4,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  elsewhereWords: { flex: 1, color: colors.text, fontSize: 14 },
  elsewhereKey: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  mic: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  line: { flex: 1, overflow: "hidden", justifyContent: "flex-end" },
  lineQuiet: { color: colors.muted },
  spoken: { color: colors.text, fontSize: 16, lineHeight: 24 },
  waitingPart: { color: colors.muted },
  failedPart: { color: colors.danger, fontSize: 13 },
  retry: { color: colors.danger, fontSize: 13, textDecorationLine: "underline" },
  statusBad: { color: colors.danger },
  levelLine: { flex: 1 },
  keysTime: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  timeText: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#ef4444" },
  keyOutline: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  keyQuiet: { backgroundColor: colors.border },
  keySend: { backgroundColor: colors.accent },
  panel: { flex: 1 },
  panelInner: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 24, gap: 14 },
  panelHead: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  dotBig: { width: 12, height: 12, borderRadius: 6, backgroundColor: "#ef4444" },
  panelTime: { color: colors.text, fontSize: 34, fontWeight: "300", fontVariant: ["tabular-nums"] },
  panelLevel: { height: 96 },
  panelStatus: { color: colors.muted, fontSize: 14, lineHeight: 20, textAlign: "center" },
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
    minHeight: 32,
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
