/**
 * The message box, a floating card as in the ChatGPT and Claude apps: the text on top, one round button under it on
 * the right. ↑ sends to an idle chat; while omp works ↑ queues (the message waits for the reply's end) and, with nothing
 * typed, ■ stops (the queued messages come back into the box). A touch and hold on ↑ queues the message for later
 * (when the chat is free, after its usage window resets, or at a time). While omp works, ⏸ pauses every agent at its
 * next step (as `/pause`), ▶ resumes. The queued messages show above the box, each with Edit. A message that fails to
 * send, or that Stop took back before omp started it, comes back too. What is typed is kept per chat (`draft`), across
 * switching chats. Photos and files (＋) show above the text; a file uploads into the chat's folder at once, and Send
 * waits for it.
 */
import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type TaskWhen,
  WorkspaceFilesPort,
  WorkspaceRelativePath,
  withAttached,
} from "@omp-app/contracts";
import type { PlanModeStatus } from "@omp-app/contracts/chat-host";
import * as Haptics from "expo-haptics";
import { memo, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { btwQuestion } from "../../ui/src/btw/btw";
import { compactImageMarkers, renumberImageMarkers } from "../../ui/src/chat/imageMarkers";
import { expandMentions, shortenMentions } from "../../ui/src/chat/mentionLabels";
import type { ChatModel, ChatQueue, GoingMessage } from "../../ui/src/chat/store";
import { useTakeBack } from "../../ui/src/chat/takeBack";
import { quickTimes } from "../../ui/src/chat/taskTime";
import { shellRun } from "../../ui/src/chat/triggers";
import { holdReason } from "../../ui/src/chat/usagePause";
import { useDrawn } from "../../ui/src/perf/drawn";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useVoiceSettings } from "../../ui/src/voice/settings";
import { AddSecretSheet } from "./AddSecretSheet";
import { AttachPanel } from "./AttachPanel";
import {
  CameraRefused,
  markersFor,
  type PickedImage,
  pickFiles,
  pickImages,
  sizeText,
} from "./attachments";
import { BoxMenuPanel } from "./BoxMenuPanel";
import { type Attached, attachedKey, boxAttachments } from "./boxAttachments";
import { backToBox, inFront, saidTo, showsBox } from "./boxBack";
import { BoxDraft } from "./boxDraft";
import { attachFiles, sendAttached } from "./boxFiles";
import { useBoxJumps } from "./boxJumps";
import { BoxMarks } from "./boxMarks";
import { chooseRow, type MenuRow } from "./boxMenu";
import { ChatSheet } from "./ChatSheet";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { crumb } from "./diagnostics";
import { useKeyboardRoom } from "./keyboard";
import { ModelChip } from "./ModelChip";
import { PausedRow, QueueRows } from "./QueueRows";
import { QuickPanel } from "./QuickPanel";
import { smoothKey } from "./smoothness";
import { spokenAt } from "./spoken";
import { colors } from "./theme";
import { useBoxMenu } from "./useBoxMenu";
import {
  MicButton,
  RecentRecordings,
  RecordingElsewhere,
  RecordingKeys,
  RecordingLine,
  RecoveredRecording,
  useRecordingHere,
  VoicePanel,
} from "./VoiceControls";
import { voiceUsable } from "./voice";
import { keptEdit, snappedSelection } from "./wholePointers";

/** omp's `/pause`: the box pauses the chat itself rather than sending it. */
const PAUSE_TEXT = /^\/pause(?:\s|$)/;

/** The input's height: one line at least, about seven at most (then it scrolls). */
const INPUT_MIN = 24;
const INPUT_MAX = 160;
/** The ⚡ panel opens and closes in about the keyboard's time, easing out as it does. */
const PANEL_TIMING = { duration: 250, easing: Easing.bezier(0.2, 0.8, 0.2, 1) } as const;

/**
 * Sends through `chat`, with the flight recorder's lines for it (never the words): whether it starts a turn or goes
 * into one the app thinks runs, and how it ended. Messages sent after a server restart once went nowhere with nothing to
 * tell which (test iPhone, 2026-12-02).
 */
async function recordedSend(
  chat: NativeChat,
  mode: "steer" | "followUp",
  send: () => Promise<void>,
): Promise<void> {
  crumb(`send ${chat.store.getSnapshot().working ? mode : "new turn"}`);
  try {
    await send();
    crumb("send ok");
  } catch (error) {
    crumb(`send failed ${error instanceof AppFailure ? error.appError.code : "error"}`);
    throw error;
  }
}

/** A mention from Files, which goes into the box after what is typed. `n` counts them, each applied once. */
export interface Mention {
  readonly text: string;
  readonly n: number;
}

export const Composer = memo(function Composer({
  client,
  chat,
  title,
  working,
  queue,
  going,
  stopping,
  draft,
  onDraft,
  onSending,
  model,
  thinking,
  planMode,
  mention,
  sheetAsked,
  pausedAt,
  held,
  sent,
  onBtw,
  onRoles,
  pills,
  gutter,
}: {
  client: AppClient;
  chat: NativeChat;
  /** The chat's name, for other boxes while this one records. */
  title: string;
  working: boolean;
  queue: ChatQueue;
  going: readonly GoingMessage[];
  /** Stop was pressed and the reply has not ended yet. */
  stopping: boolean;
  /** What was typed in this chat before (the box starts with it). */
  draft: string;
  onDraft: (text: string) => void;
  /** A message goes from this box now (typed, spoken or a quick prompt). */
  onSending: () => void;
  /** The chat's model, thinking level and plan mode: the empty box names the first two, ＋ changes all three. */
  model: ChatModel | null;
  thinking: string | null;
  planMode: PlanModeStatus | null;
  mention: Mention | null;
  /** Counts the asks to open the ＋ sheet from elsewhere (a failed request's Switch model); each opens it once. */
  sheetAsked: number;
  /** When omp's pause began (epoch ms), or null; what was sent while paused waits (`held`). */
  pausedAt: number | null;
  held: readonly string[];
  /** What was sent in this chat, oldest first: the quick panel's Sent. */
  sent: readonly string[];
  /** `/btw` was typed: the chat's side questions show (Details, Questions). */
  onBtw: () => void;
  /** omp's roles and models, from the ＋ sheet's model menu. */
  onRoles: () => void;
  /** The row above the box (`ChatPills`): the to-do list's progress and the agents running. */
  pills: ReactNode;
  /** The empty room at each side of the box in a wide chat: a panel in the keyboard's place fills it too. */
  gutter: number;
  /** A recording that runs shows here: of several chats' boxes, in the one it was started in. */
}) {
  const [sheet, setSheet] = useState(false);
  // The sheet opened from the model chip's All models…: straight on the model menu.
  const [sheetPicking, setSheetPicking] = useState(false);
  useEffect(() => {
    if (sheetAsked > 0) setSheet(true);
  }, [sheetAsked]);
  const [text, setText] = useState(draft);
  // Where the caret is (the `/` and `@` menu reads it), and where a chosen row puts it, held for one change.
  const [caret, setCaret] = useState(draft.length);
  const [placeCaret, setPlaceCaret] = useState<{ start: number; end: number } | null>(null);
  // The box as it is now, for a recording's words, which come back seconds after it was started.
  const textNow = useRef(text);
  textNow.current = text;
  const caretNow = useRef(caret);
  caretNow.current = caret;
  const [secret, setSecret] = useState(false);
  /** Recent recordings, from ＋'s panel while voice input is on. */
  const [recent, setRecent] = useState(false);
  const voiceOn = voiceUsable(useVoiceSettings(client));
  /**
   * A saved secret's placeholder or a picture's marker, in the box where the caret is now: a picture comes seconds after
   * Photos was tapped (a large or iCloud one), and the box as it was then lost what was typed meanwhile (the simulator's
   * f2-attach flow, 2026-12-20).
   */
  function insertAtCaret(inserted: string) {
    const current = textNow.current;
    const at = Math.min(caretNow.current, current.length);
    const next = current.slice(0, at) + inserted + current.slice(at);
    textNow.current = next;
    caretNow.current = at + inserted.length;
    setText(next);
    setCaret(at + inserted.length);
    setPlaceCaret({ start: at + inserted.length, end: at + inserted.length });
  }
  /**
   * The mention links an extension's row put in, as the box shows them (`@Label`) and what each stands for: the message
   * goes out with the links back in place (`mentionLabels.ts`, as the web's box).
   */
  const taken = chat.draft.links;
  const menu = useBoxMenu(chat, text, caret, taken);
  useDrawn("message box");
  useWaitProbe(
    chat.client,
    `box: ${menu.trigger?.kind === "command" ? "/ commands" : "@ files"}`,
    menu.trigger !== null && menu.loading && menu.rows.length === 0,
    "chat",
  );
  function choose(row: MenuRow) {
    if (menu.trigger === null) return;
    void Haptics.selectionAsync();
    const chosen = chooseRow(text, menu.trigger, row);
    const next = shortenMentions(chosen.text, chosen.caret, taken);
    setText(next.text);
    setCaret(next.caret);
    setPlaceCaret({ start: next.caret, end: next.caret });
  }
  // Pointers stay one piece (`wholePointers.ts`): the latest text (a selection event can come before the box draws it)
  // and where the caret was last, so an arrow steps over a pointer rather than into it.
  const latestText = useRef(text);
  latestText.current = text;
  const lastCaret = useRef<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** A problem only Settings can solve (the camera refused): while it is the one shown, it offers Open Settings. */
  const [settingsProblem, setSettingsProblem] = useState<string | null>(null);
  // The ⚡ panel or ＋'s attach panel, in the keyboard's place: open, the keyboard goes; the box focused again, it goes.
  // While the keyboard comes back it stays (`closing`), shrinking as the keyboard rises, so the box does not move
  // (`panelStyle`); `shownPanel` is what it shows meanwhile.
  const [panel, setPanel] = useState<"quick" | "attach" | "voice" | null>(null);
  const shownPanel = useRef<"quick" | "attach" | "voice">("quick");
  const titleNow = useRef(title);
  titleNow.current = title;
  /** Whether the keyboard was up when recording began: it comes back when the recording ends. */
  const voiceFromKeyboard = useRef(false);
  // While this box records, it shows the recording in place of its text and keys (`RecordingLine`, `RecordingKeys`).
  const [voiceOwner] = useState(() => ({
    key: () => `chat:${chat.threadId ?? chat.box}`,
    get title() {
      return titleNow.current;
    },
  }));
  const recording = useRecordingHere(client, voiceOwner);
  if (panel !== null) shownPanel.current = panel;
  const quick = panel === "quick";
  const [closing, setClosing] = useState(false);
  // The panel glides down after it was left without the keyboard (`leavePanel`): it stays drawn until it is gone, as the
  // keyboard does, or the box fell its whole height in one frame (306 pt when a recording from an idle box ended, the
  // box-jump detector on the test iPhone, 2026-12-08).
  const [leaving, setLeaving] = useState(false);
  const box = useRef<TextInputInstance>(null);
  // How far the box's text has scrolled, for the chips behind it (`BoxMarks`).
  const [boxScroll, setBoxScroll] = useState(0);
  // The input's height: its text's (24 to 160 pt), eased over 160 ms after the first measure. A box that dropped four
  // lines in one frame after a send was a box-jump report (57 pt, 2026-12-02).
  const inputHeight = useSharedValue(INPUT_MIN);
  const measured = useRef(false);
  const fitInput = (content: number) => {
    const next = Math.min(Math.max(content, INPUT_MIN), INPUT_MAX);
    if (!measured.current) {
      measured.current = true;
      inputHeight.value = next;
    } else inputHeight.value = withTiming(next, { duration: 160 });
  };
  const inputHeightStyle = useAnimatedStyle(() => ({ height: inputHeight.value }));
  // Where the box moves by itself, reported to the server (`boxJumps.ts`), with what was done on it just before.
  // The ⚡ panel's height now (set below): what it adds under the box is a move the detector expects, as the keyboard's.
  const panelHeight = useSharedValue(0);
  const insets = useSafeAreaInsets();
  // The room under the box follows the keyboard frame by frame: the larger of the keyboard and the home indicator,
  // plus 8 pt, with no step when the keyboard is announced (`keyboard.ts`).
  const room = useKeyboardRoom(insets.bottom, 8);
  const jumps = useBoxJumps(client, "chat", room.under, panelHeight);
  const menuOpen = menu.trigger !== null;
  useEffect(() => {
    if (menuOpen) jumps.tag("menu");
  }, [menuOpen, jumps]);
  /** The panel goes; the keyboard is coming (the box was focused), and takes its place. */
  function closePanel() {
    if (panel === null) return;
    setClosing(true);
    setPanel(null);
  }
  /** ⚡ or ＋: its panel in the keyboard's place, or, open already, back to the keyboard. */
  function togglePanel(which: "quick" | "attach") {
    void Haptics.selectionAsync();
    jumps.tag(panel === which ? `${which}-close` : `${which}-open`);
    if (panel === which) {
      closePanel();
      box.current?.focus();
      return;
    }
    Keyboard.dismiss();
    setPanel(which);
  }
  /** The attach panel goes without the keyboard: what its row opens takes the screen. */
  function leavePanel() {
    setPanel(null);
    setLeaving(true);
    panelOpen.value = withTiming(0, PANEL_TIMING, (finished) => {
      if (finished) runOnJS(setLeaving)(false);
    });
  }
  /** A quick prompt, sent at once: a steer while omp works, the next message when it is idle. */
  function sendQuick(prompt: string) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setProblem(null);
    onSending();
    recordedSend(chat, "steer", () => chat.send(prompt, "steer")).catch((error: unknown) =>
      setProblem(`Not sent: ${error instanceof Error ? error.message : String(error)}`),
    );
  }
  /** A prompt or an earlier message, put in the box to change before sending. */
  function putQuick(words: string) {
    setText((current) => (current.trim() === "" ? words : `${current.trimEnd()} ${words}`));
    closePanel();
    box.current?.focus();
  }
  // Kept with the text, while other chats are looked at and after iOS ended the app (`boxAttachments`).
  const attached = useSyncExternalStore(boxAttachments.subscribe, () =>
    boxAttachments.of(chat.box),
  );
  const setAttached = (next: (now: readonly Attached[]) => readonly Attached[]) =>
    boxAttachments.change(chat.box, next);
  // What comes back to the box (an Edit, a queued message, one that did not go) goes in front of what it holds.
  const spokenNow = useRef<(words: string, send: boolean) => void>(() => undefined);
  useEffect(
    () =>
      showsBox({
        chat,
        hear: (words, send) => spokenNow.current(words, send),
        take: (message) => {
          const back = inFront(message, textNow.current);
          textNow.current = shortenMentions(back.text, 0, chat.draft.links).text;
          setText(textNow.current);
          boxAttachments.change(chat.box, (now) => [...back.attached, ...now]);
        },
      }),
    [chat],
  );
  const applied = useRef(0);
  useEffect(() => {
    if (mention === null || mention.n === applied.current) return;
    applied.current = mention.n;
    setText((was) =>
      was === "" || /\s$/.test(was) ? `${was}${mention.text}` : `${was} ${mention.text}`,
    );
  }, [mention]);
  /**
   * How far the ⚡ panel is open: it opens when no keyboard leaves room for it, and closes after, over the keyboard's
   * own time and curve (iOS's keyboard takes about 250 ms, easing out), so the box glides as it does with the keyboard:
   * at 160 ms the box moved up to 71 pt in a frame (box-jump detector, 2026-12-02).
   */
  const panelOpen = useSharedValue(0);
  useEffect(() => {
    if (panel === null) return;
    // Opened again while the last one glided away: that glide is over.
    setLeaving(false);
    // With the keyboard up the panel takes exactly the room it leaves, frame by frame, so the box stays put; with none,
    // it rises over the keyboard's own time.
    panelOpen.value = room.height.value > 0 ? 1 : withTiming(1, PANEL_TIMING);
  }, [panel, panelOpen, room.height]);
  // A recording that ended takes its display away: the keyboard comes back when it was up before, else the box settles.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the recording's end closes its display.
  useEffect(() => {
    if (recording || panel !== "voice") return;
    if (voiceFromKeyboard.current) {
      closePanel();
      box.current?.focus();
    } else leavePanel();
  }, [recording]);
  useEffect(() => {
    if (!closing) return;
    // Once the keyboard is all the way up (or after a while, with no keyboard coming), the panel is gone.
    const done = () => {
      setClosing(false);
      panelOpen.value = withTiming(0, PANEL_TIMING);
    };
    const shown = Keyboard.addListener("keyboardDidShow", done);
    const later = setTimeout(done, 700);
    return () => {
      shown.remove();
      clearTimeout(later);
    };
  }, [closing, panelOpen]);
  const bottomInset = insets.bottom;
  // The panel takes the room the keyboard leaves, so the box stays where it is: the keyboard's full height less where
  // it is now and less the home indicator's room the box keeps below.
  useAnimatedReaction(
    () => {
      const keyboard = room.height.value;
      const left = Math.max(0, room.full.value - keyboard - Math.max(bottomInset - keyboard, 0));
      return Math.min(left, (room.full.value - bottomInset) * panelOpen.value);
    },
    (height) => {
      panelHeight.value = height;
    },
  );
  // The panel is solid, as the keyboard it stands for: it spans the screen's width and reaches its bottom edge, over
  // the room the box keeps under itself for the home indicator, so nothing of the chat shows through (2026-12-07: the
  // ＋ panel's rows were drawn over the transcript).
  const panelStyle = useAnimatedStyle(() => {
    const under = panelHeight.value > 0 ? Math.max(bottomInset - room.height.value, 0) + 8 : 0;
    return { height: panelHeight.value + under, marginBottom: -under, paddingBottom: under };
  });
  const uploading = attached.some(
    (each) => each.kind === "file" && !each.done && each.failed === null,
  );
  /** Send now was pressed on a recording while a file is still on its way. */
  const [sendsOnceThere, setSendsOnceThere] = useState(false);
  // A file that did not get there is nothing to send.
  const typed =
    text.trim() !== "" || attached.some((each) => each.kind === "image" || each.failed === null);

  /**
   * A touch and hold on Send: while omp works, "After this reply" (omp's follow-up queue, the web's Ctrl+Enter); and
   * queue for later (#14), the typed words as a task for this chat.
   */
  function queueLater() {
    const value = text.trim();
    const afterReply = working ? ["After this reply"] : [];
    const tasks: { label: string; when: TaskWhen }[] =
      value === "" || attached.length > 0
        ? []
        : [
            { label: "When this chat is free", when: { kind: "free" } },
            { label: "After its usage window resets", when: { kind: "reset" } },
            ...quickTimes(Date.now()).map((quick) => ({
              label: quick.label,
              when: { kind: "at", at: quick.at } as const,
            })),
          ];
    if (afterReply.length === 0 && tasks.length === 0) {
      setProblem("Queue for later takes typed words alone.");
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: working ? "Send it later" : "Queue this message for later",
        options: [...afterReply, ...tasks.map((choice) => choice.label), "Cancel"],
        cancelButtonIndex: afterReply.length + tasks.length,
      },
      (index) => {
        if (index < afterReply.length) {
          void send("followUp");
          return;
        }
        const choice = tasks[index - afterReply.length];
        if (choice === undefined) return;
        setProblem(null);
        chat.queueTask(value, choice.when).then(
          () => {
            // Only what was queued leaves the box; anything typed since stays.
            setText((now) => (now.trim() === value ? "" : now));
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          },
          (error: unknown) =>
            setProblem(`Not queued: ${error instanceof Error ? error.message : String(error)}`),
        );
      },
    );
  }

  /** Edit on a queued message: out of omp's queue and back into the box, with its pictures. */
  const takeBack = useTakeBack(queue, going, (message, queueName) => {
    setProblem(null);
    chat.takeQueued(message, queueName).then(
      (back) => (back === null ? undefined : backToBox(client, chat, [back])),
      (error: unknown) =>
        setProblem(
          `Could not take it back: ${error instanceof Error ? error.message : String(error)}`,
        ),
    );
  });

  function pauseOrResume() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setProblem(null);
    (pausedAt === null ? chat.pause() : chat.resume()).catch((error: unknown) =>
      setProblem(
        `${pausedAt === null ? "Not paused" : "Not resumed"}: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }

  // Paused by its usage pause: the paused row says at which limit and when the chat goes on, as the web's does.
  const pauseReason = useSyncExternalStore(chat.store.subscribe, () => {
    const usagePause = chat.store.getSnapshot().usagePause;
    return usagePause?.hold == null ? undefined : holdReason(usagePause.percent, usagePause.hold);
  });

  const keep = useRef(onDraft);
  keep.current = onDraft;
  useEffect(() => keep.current(text), [text]);
  // The chat's kept text, on the phone and on the server (`BoxDraft`). What this box starts with is, in a chat that
  // exists, a text its draft had before; a new chat's was given to it (`startNew`) and is kept from here on.
  const boxDraft = useRef<BoxDraft | null>(null);
  const startsWith = useRef(draft);
  useEffect(() => {
    const kept = new BoxDraft(
      chat.draft,
      {
        text: () => textNow.current,
        take: (next) => {
          textNow.current = next;
          setText(next);
          setCaret(next.length);
        },
      },
      chat.threadId === null ? "" : startsWith.current,
    );
    boxDraft.current = kept;
    return () => kept.stop();
  }, [chat]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another chat's draft reads its own text first
  useEffect(() => boxDraft.current?.changed(text), [chat, text]);
  // A message Stop took back before omp started its turn (or one omp refused) comes back into the box.
  useEffect(
    () => chat.store.onSendDropped((sent) => void backToBox(client, chat, [sent])),
    [client, chat],
  );

  /**
   * Photos go into the box as they are, each named at the caret by its marker (`[Image #N, WxH]`), as the web's box
   * does; each file starts uploading into the chat's folder at once.
   */
  /** Pictures into the box, each named at the caret by its marker; their keys there. */
  function addImages(images: PickedImage[]): string[] {
    if (images.length === 0) return [];
    const first = boxAttachments.of(chat.box).filter((each) => each.kind === "image").length + 1;
    const added = images.map((picked): Attached => ({ kind: "image", key: attachedKey(), picked }));
    setAttached((list) => [...list, ...added]);
    insertAtCaret(
      markersFor(
        textNow.current.slice(0, Math.min(caretNow.current, textNow.current.length)),
        first,
        images,
      ),
    );
    return added.map((each) => each.key);
  }

  async function attach(from: "library" | "camera" | "files") {
    setProblem(null);
    try {
      if (from !== "files") {
        addImages(await pickImages(from));
        return;
      }
      const files = await pickFiles();
      if (files.length === 0) return;
      await attachFiles(client, chat, files);
    } catch (error) {
      const words = error instanceof Error ? error.message : String(error);
      setProblem(words);
      setSettingsProblem(error instanceof CameraRefused ? words : null);
    }
  }

  /**
   * Takes an attachment out of the box: a picture's marker goes with it and the later ones move up a number; an
   * uploaded file goes from the chat's folder to the trash.
   */
  function detach(item: Attached) {
    if (item.kind === "image") {
      const gone =
        attached
          .filter((each) => each.kind === "image")
          .findIndex((each) => each.key === item.key) + 1;
      // Only spaces left once the last marker went: the box is empty again, its placeholder back.
      setText((now) => {
        const next = renumberImageMarkers(now, (n) => (n === gone ? null : n > gone ? n - 1 : n));
        return next.trim() === "" ? "" : next;
      });
    }
    setAttached((list) => list.filter((each) => each.key !== item.key));
    if (item.kind === "file" && item.done && item.folder !== null)
      void client
        .port(WorkspaceFilesPort)
        .trash({ folder: item.folder, path: WorkspaceRelativePath.parse(item.name) })
        .catch(() => undefined);
  }

  async function send(mode: "steer" | "followUp", submittedText = text) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    jumps.tag("send");
    const value = submittedText;
    // A file that did not get there stays in the box, to be tried again.
    const items = attached.filter((each) => each.kind === "image" || each.failed === null);
    // As omp's terminal sends (`imageMarkers.ts`): a picture whose marker was deleted stays behind, the others go
    // numbered 1..K in the text.
    const pictures = items.flatMap((each) => (each.kind === "image" ? [each.picked.image] : []));
    const compacted = compactImageMarkers(value, pictures.length);
    const images = compacted.keep.flatMap((place) => pictures[place] ?? []);
    const files = items.flatMap((each) =>
      each.kind === "file" && each.done ? [{ name: each.name, size: sizeText(each.size) }] : [],
    );
    setText("");
    setAttached((now) => now.filter((each) => !items.some(({ key }) => key === each.key)));
    setProblem(null);
    // omp's `/pause`, caught here, so a chat that works does not get it as a steer.
    if (PAUSE_TEXT.test(value.trim()) && items.length === 0) {
      pauseOrResume();
      return;
    }
    // omp's `/btw`: a side question, answered beside the chat and kept out of it; `/btw` alone shows them.
    const question = items.length === 0 ? btwQuestion(value) : null;
    if (question !== null) {
      if (question === "") {
        onBtw();
        return;
      }
      try {
        const record = await chat.askBtw(question);
        chat.btw.reveal(record.id);
        onBtw();
      } catch (error) {
        await backToBox(client, chat, [{ text: value }]);
        setProblem(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    // omp's `!` (bash) and `$` (Python) runs, recorded in the chat; doubled, kept out of the model's context.
    const run = items.length === 0 ? shellRun(value) : null;
    if (run !== null && run.input !== "") {
      try {
        await chat.runShell(run);
      } catch (error) {
        await backToBox(client, chat, [{ text: value }]);
        setProblem(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    // The labels the box showed go out as their links again, which the extension reads.
    const message = withAttached(expandMentions(compacted.text, taken), files);
    onSending();
    try {
      await recordedSend(chat, mode, () => chat.send(message, mode, images));
    } catch (error) {
      await backToBox(client, chat, [{ text: value, attached: items }]);
      setProblem(error instanceof Error ? error.message : String(error));
    }
  }

  // What voice input heard, put in the box at the caret; Send now sends it at once, through this render's `send` and
  // `working` (attachments added meanwhile go too).
  spokenNow.current = (words, andSend) => {
    const next = spokenAt(textNow.current, caretNow.current, words);
    setText(next.text);
    setCaret(next.caret);
    setPlaceCaret({ start: next.caret, end: next.caret });
    if (andSend && uploading) setSendsOnceThere(true);
    else if (andSend) void send(working ? "followUp" : "steer", next.text);
  };
  // Send now, with a file still on its way: the message waits for it, as the Send button does. It went without the file
  // before, whose chip was gone with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: sends once, when the last file is there or has failed
  useEffect(() => {
    if (!sendsOnceThere || uploading) return;
    setSendsOnceThere(false);
    if (attached.some((each) => each.kind === "file" && each.failed !== null))
      setProblem("Not sent yet: a file did not get there.");
    else void send(working ? "followUp" : "steer");
  }, [sendsOnceThere, uploading]);
  // The recording keeps the handler it started with, and may be written out once this box is gone.
  const spoken = (words: string, andSend: boolean) =>
    void saidTo(client, chat, words, andSend).then((shown) => {
      if (!shown && andSend)
        Alert.alert(
          "Not sent",
          `You left ${titleNow.current} before the recording was written out. Its words are in the message box there.`,
        );
    });

  async function stop() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setProblem(null);
    try {
      const back = await chat.stop();
      await backToBox(client, chat, back);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  }

  // As the web's box: Send while omp works steers it (omp takes it in without stopping); a touch and hold sends it
  // after this reply instead (`queueLater`).
  const action = !working
    ? { label: "Send", run: () => void send("steer"), enabled: typed && !uploading }
    : typed
      ? { label: "Send", run: () => void send("steer"), enabled: !uploading }
      : { label: "Stop", run: () => void stop(), enabled: true };
  const stops = action.label === "Stop";

  return (
    <Animated.View style={[styles.wrap, room.homeStyle]} pointerEvents="box-none">
      {/* While omp works, the box's Pause and Stop say so; no line above it (the owner, 2026-12-04: too crowded). */}
      {pausedAt === null ? null : (
        <PausedRow pausedAt={pausedAt} held={held} reason={pauseReason} onResume={pauseOrResume} />
      )}
      {pills}
      <RecordingElsewhere client={client} owner={voiceOwner} />
      {sendsOnceThere ? (
        <Text style={styles.waits} onPress={() => setSendsOnceThere(false)}>
          Sends once the file is there. Tap to keep it in the box.
        </Text>
      ) : null}
      <RecoveredRecording client={client} onText={(words) => spoken(words, false)} />
      <QueueRows queue={queue} going={going} onEdit={takeBack} />
      {problem === null ? null : (
        <Text style={styles.problem}>
          {problem}
          {problem === settingsProblem ? (
            <Text style={styles.problemAction} onPress={() => void Linking.openSettings()}>
              {"  Open Settings"}
            </Text>
          ) : null}
        </Text>
      )}
      {menu.trigger === null ? null : (
        <BoxMenuPanel
          trigger={menu.trigger}
          rows={menu.rows}
          loading={menu.loading}
          onChoose={choose}
          onDismiss={menu.dismiss}
        />
      )}
      <Animated.View ref={jumps.ref} onLayout={jumps.onLayout} style={styles.card}>
        {/* While this box records it keeps its shape: the words heard take the typed text's place, the recording's keys
            the usual keys', and the big voice display opens in the keyboard's place (`VoicePanel`). */}
        {attached.length === 0 ? null : (
          <ScrollView
            automaticallyAdjustsScrollIndicatorInsets={false}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chips}
          >
            {attached.map((item, index) => (
              <View key={item.key} style={styles.attachment}>
                {item.kind === "image" ? (
                  <Image
                    source={{ uri: item.picked.uri }}
                    style={styles.thumb}
                    accessibilityLabel={`Image ${attached.slice(0, index + 1).filter((each) => each.kind === "image").length}`}
                  />
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      item.failed === null ? item.name : `${item.name} was not sent. Try again`
                    }
                    disabled={item.failed === null}
                    onPress={() => {
                      setProblem(null);
                      void sendAttached(client, chat, item);
                    }}
                    style={styles.fileChip}
                  >
                    <Text style={styles.fileName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text
                      style={[styles.fileState, item.failed !== null && styles.failed]}
                      numberOfLines={1}
                    >
                      {item.failed !== null
                        ? "Not sent. Tap to try again"
                        : item.done
                          ? sizeText(item.size)
                          : `${Math.floor((item.sent / Math.max(item.size, 1)) * 100)}%`}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${item.kind === "image" ? "image" : item.name}`}
                  onPress={() => detach(item)}
                  hitSlop={8}
                  style={styles.remove}
                >
                  <Icon name="xmark" size={9} color={colors.background} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}
        {/* The box's height eases to its text's, so it shrinks over a few frames after a send rather than at once. */}
        <Animated.View style={inputHeightStyle}>
          {/* The text's own height, laid out unseen in the field's font and width: a field whose height is set from
              outside no longer reports its content's size, so the box stayed one line (2026-12-04). A last empty line
              counts as a line. */}
          <Text
            pointerEvents="none"
            style={[styles.input, styles.measure]}
            onLayout={({ nativeEvent }) => fitInput(nativeEvent.layout.height)}
          >
            {text === "" || text.endsWith("\n") ? `${text} ` : text}
          </Text>
          {recording ? (
            <RecordingLine client={client} owner={voiceOwner} textStyle={styles.input} />
          ) : (
            <>
              <BoxMarks
                text={text}
                known={taken.keys()}
                textStyle={styles.input}
                offset={boxScroll}
              />
              <TextInput
                ref={box}
                onFocus={closePanel}
                style={[styles.input, styles.inputFill]}
                value={text}
                onScroll={({ nativeEvent }) => setBoxScroll(nativeEvent.contentOffset.y)}
                onChangeText={(next) => {
                  smoothKey();
                  setProblem(null);
                  const kept = keptEdit(latestText.current, next, taken.keys());
                  if (kept === null) {
                    latestText.current = next;
                    setText(next);
                    return;
                  }
                  latestText.current = kept.text;
                  setText(kept.text);
                  setCaret(kept.caret);
                  setPlaceCaret({ start: kept.caret, end: kept.caret });
                }}
                selection={placeCaret ?? undefined}
                onSelectionChange={({ nativeEvent }) => {
                  const { start, end } = nativeEvent.selection;
                  const snapped = snappedSelection(
                    start,
                    end,
                    latestText.current,
                    taken.keys(),
                    lastCaret.current,
                  );
                  lastCaret.current = snapped.end;
                  setCaret(snapped.end);
                  if (snapped.start !== start || snapped.end !== end) setPlaceCaret(snapped);
                  else if (placeCaret !== null) setPlaceCaret(null);
                }}
                placeholder="Ask omp"
                placeholderTextColor={colors.muted}
                multiline
                accessibilityLabel="Message"
                testID="message-box"
              />
            </>
          )}
        </Animated.View>
        {recording ? (
          <View style={styles.bar}>
            <RecordingKeys
              client={client}
              owner={voiceOwner}
              onText={spoken}
              keyStyle={styles.button}
            />
          </View>
        ) : (
          <View style={styles.bar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={panel === "attach" ? "Close attach" : "Attach"}
              onPress={() => togglePanel("attach")}
              hitSlop={8}
              style={({ pressed }) => [styles.button, styles.plus, pressed && styles.pressed]}
            >
              <Icon name={panel === "attach" ? "xmark" : "plus"} size={16} color={colors.text} />
            </Pressable>
            {planMode?.enabled === true ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Plan mode on; turn it off"
                onPress={() => void chat.setPlanMode(false).catch(() => undefined)}
                hitSlop={8}
                style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
              >
                <Text style={styles.chipText}>Plan</Text>
              </Pressable>
            ) : null}
            <ModelChip
              chat={chat}
              model={model}
              thinking={thinking}
              onAllModels={() => {
                setSheetPicking(true);
                setSheet(true);
              }}
              onRoles={onRoles}
            />
            <View style={styles.grow} />
            {/* Every key keeps its place (owner, Dec 21: "make it so that it's always the same"): ⚡ and Send/Stop
                always at the end; Pause and the mic in places of their own to their left, left empty when not
                offered, so neither moves the others when a reply starts or voice input's settings arrive. */}
            {working || pausedAt !== null ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={pausedAt === null ? "Pause" : "Resume"}
                onPress={pauseOrResume}
                hitSlop={8}
                style={({ pressed }) => [styles.button, styles.idle, pressed && styles.pressed]}
              >
                <Icon
                  name={pausedAt === null ? "pause.fill" : "play.fill"}
                  size={13}
                  color={colors.text}
                />
              </Pressable>
            ) : (
              <View style={styles.button} />
            )}
            {voiceOn ? (
              <MicButton
                client={client}
                owner={voiceOwner}
                style={[styles.button, styles.idle]}
                onStart={() => {
                  jumps.tag("voice");
                  // The big voice display takes the keyboard's place, so the box stays where it is.
                  voiceFromKeyboard.current = Keyboard.isVisible();
                  Keyboard.dismiss();
                  setPanel("voice");
                }}
                onText={spoken}
              />
            ) : (
              <View style={styles.button} />
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={quick ? "Close quick prompts" : "Quick prompts"}
              onPress={() => togglePanel("quick")}
              hitSlop={8}
              style={({ pressed }) => [styles.button, styles.idle, pressed && styles.pressed]}
            >
              <Icon name={quick ? "keyboard" : "bolt.fill"} size={14} color={colors.text} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={action.label}
              disabled={!action.enabled}
              onPress={action.run}
              onLongPress={stops ? undefined : queueLater}
              accessibilityHint={
                stops
                  ? undefined
                  : working
                    ? "Touch and hold to send it after this reply, or later"
                    : "Touch and hold to queue it for later"
              }
              hitSlop={8}
              style={({ pressed }) => [
                styles.button,
                stops ? styles.stop : action.enabled ? styles.go : styles.idle,
                pressed && styles.pressed,
              ]}
            >
              {stops && stopping ? (
                <ActivityIndicator size="small" color={colors.background} />
              ) : (
                <Icon
                  name={stops ? "stop.fill" : "arrow.up"}
                  size={stops ? 13 : 16}
                  color={
                    stops ? colors.background : action.enabled ? colors.onAccent : colors.muted
                  }
                />
              )}
            </Pressable>
          </View>
        )}
      </Animated.View>
      {panel !== null || closing || leaving ? (
        <Animated.View
          style={[
            styles.panel,
            { marginHorizontal: -BOX_SIDE - gutter, paddingHorizontal: BOX_SIDE + gutter },
            panelStyle,
          ]}
        >
          {shownPanel.current === "voice" ? (
            <VoicePanel client={client} owner={voiceOwner} />
          ) : shownPanel.current === "quick" ? (
            <QuickPanel history={sent} disabled={false} onSend={sendQuick} onPut={putQuick} />
          ) : (
            <AttachPanel
              attachedKeys={new Set(attached.map((each) => each.key))}
              onPhoto={(picture) => addImages([picture])[0] ?? null}
              onRemove={(key) => {
                const item = boxAttachments.of(chat.box).find((each) => each.key === key);
                if (item !== undefined) detach(item);
              }}
              onCamera={() => void attach("camera")}
              onLibrary={() => void attach("library")}
              onFiles={() => void attach("files")}
              onSecret={() => {
                leavePanel();
                setSecret(true);
              }}
              {...(voiceOn
                ? {
                    onRecent: () => {
                      leavePanel();
                      setRecent(true);
                    },
                  }
                : {})}
              onSettings={() => {
                leavePanel();
                setSheet(true);
              }}
              closed={false}
            />
          )}
        </Animated.View>
      ) : null}
      <ChatSheet
        chat={chat}
        visible={sheet}
        onClose={() => {
          setSheet(false);
          setSheetPicking(false);
        }}
        startPicking={sheetPicking}
        model={model}
        planMode={planMode}
        onRoles={() => {
          setSheet(false);
          // The page opens once the sheet has gone (one presented screen at a time on iOS).
          setTimeout(onRoles, 450);
        }}
      />
      <RecentRecordings
        client={client}
        visible={recent}
        onClose={() => setRecent(false)}
        onInsert={(words) => spoken(words, false)}
      />
      <AddSecretSheet
        client={client}
        visible={secret}
        onClose={() => setSecret(false)}
        intro="Its placeholder goes into your message where the cursor is."
        onSaved={(saved) => {
          if (saved.placeholder !== null) insertAtCaret(saved.placeholder);
        }}
      />
    </Animated.View>
  );
});

/** The room at each side of the box. */
const BOX_SIDE = 10;
/** The room between the box's rows (`wrap`'s gap); a panel in the keyboard's place cancels it above itself. */
const ROW_GAP = 4;

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: BOX_SIDE, paddingTop: 6, gap: ROW_GAP },
  // No gap above the panel: the keyboard has none, so with it the box sat 4 pt higher than with the keyboard (test
  // iPhone, 2026-12-09).
  panel: {
    backgroundColor: colors.background,
    marginTop: -ROW_GAP,
  },
  problem: { color: colors.danger, fontSize: 13, paddingHorizontal: 8 },
  waits: { color: colors.muted, fontSize: 13, paddingHorizontal: 8 },
  problemAction: { color: colors.accent, fontWeight: "600" },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 24,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  input: { color: colors.text, fontSize: 17, paddingTop: 0 },
  inputFill: { flex: 1 },
  measure: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0 },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 6 },
  grow: { flex: 1 },
  plus: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  chip: {
    height: 30,
    borderRadius: 15,
    paddingHorizontal: 12,
    justifyContent: "center",
    backgroundColor: colors.border,
  },
  chipText: { color: colors.text, fontSize: 14, fontWeight: "600" },
  button: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  go: { backgroundColor: colors.accent },
  idle: { backgroundColor: colors.border },
  stop: { backgroundColor: colors.text },
  pressed: { opacity: 0.6 },
  chips: { gap: 8, paddingBottom: 8 },
  attachment: { paddingTop: 6, paddingRight: 6 },
  thumb: { width: 56, height: 56, borderRadius: 10, backgroundColor: colors.border },
  fileChip: {
    width: 140,
    height: 56,
    borderRadius: 10,
    paddingHorizontal: 10,
    justifyContent: "center",
    backgroundColor: colors.border,
    gap: 2,
  },
  fileName: { color: colors.text, fontSize: 13, fontWeight: "500" },
  fileState: { color: colors.muted, fontSize: 12 },
  failed: { color: colors.danger },
  remove: {
    position: "absolute",
    top: 0,
    right: 0,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.text,
  },
});
