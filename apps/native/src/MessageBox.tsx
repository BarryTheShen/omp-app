/**
 * The message box, one for the whole app: a chat's (`Composer`), a thread's and Workbench's (`ThreadBox`), a helper's
 * (`HelperScreen`). A floating card as in the ChatGPT and Claude apps: the text on top, its keys in a row under it, in the
 * same places everywhere: ＋ at the left; the mic, ⚡ and ↑ at the right. Photos and files (＋) show above the text; a file
 * uploads at once, and Send waits for it. ＋'s panel, ⚡'s and the big voice display open in the keyboard's place, so the
 * box stays where it is. What a message is for, and what else a box has, is its owner's (the props).
 */
import type { AppClient } from "@omp-app/client";
import {
  expandMentions,
  type FolderPath,
  type ThreadId,
  WorkspaceFilesPort,
  WorkspaceRelativePath,
  withAttached,
} from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import * as Haptics from "expo-haptics";
import {
  type ComponentRef,
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ActivityIndicator,
  Image,
  Keyboard,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import Animated, {
  Easing,
  runOnJS,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { compactImageMarkers, renumberImageMarkers } from "../../ui/src/chat/imageMarkers";
import { shortenMentions } from "../../ui/src/chat/mentionLabels";
import { usePicturesAhead } from "../../ui/src/chat/usePicturesAhead";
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
import { inFront, type Returned } from "./boxBack";
import { attachFiles, type FilesChat, sendAttached } from "./boxFiles";
import { useBoxJumps } from "./boxJumps";
import { BoxMarks } from "./boxMarks";
import { chooseRow, type MenuRow } from "./boxMenu";
import { useBoxSized } from "./boxSized";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { SightContext } from "./inView";
import { useKeyboardHere } from "./KeyboardArea";
import { KeyboardKey, useOwnKeyboardKey } from "./KeyboardKey";
import { useKeyboardNow } from "./KeyboardNow";
import { boxHome, useKeyboardRoom } from "./keyboard";
import { useKeysPull } from "./keyboardPull";
import { tookPlace } from "./keyboardRules";
import { LateCorrection } from "./lateCorrection";
import { useLatest } from "./latest";
import { QuickPanel } from "./QuickPanel";
import { SidewaysScroll } from "./sideSwipeScroll";
import { panelRoom } from "./slides";
import { smoothKey } from "./smoothness";
import { spokenAt } from "./spoken";
import { colors } from "./theme";
import { InKeyboardsPlace } from "./tightRoom";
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
import { type VoiceOwner, voiceUsable } from "./voice";
import { keptEdit, snappedSelection } from "./wholePointers";

/** The input's height: one line at least, about seven at most (then it scrolls). */
const INPUT_MIN = 24;
const INPUT_MAX = 160;
/** How far up the box the page stands behind it: half of one with a single line, and past its round corners. */
const FOOT_IN_BOX = 32;
/** A panel opens and closes in about the keyboard's time, easing out as it does. */
const PANEL_TIMING = { duration: 250, easing: Easing.bezier(0.2, 0.8, 0.2, 1) } as const;
/** How long a panel that closed waits for the keyboard that is to take its place: for its first word, and from then on. */
const COMES_MS = 1_000;
const RISES_MS = 2_000;
/** The room under the box, over the keyboard or the home indicator. */
const UNDER = 8;
const NOTHING: readonly Attached[] = [];

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** Where a box's pictures and files are kept (`boxAttachments`), and the folder its files go up into. */
export interface BoxPlace {
  readonly box: string;
  /** The `local://` folder of the chat that gets the message; absent while none is known: no files then. */
  localFolder?(): Promise<FolderPath>;
}
const takesFiles = (place: BoxPlace | null): place is FilesChat => place?.localFolder !== undefined;

/** A message leaving the box. */
export interface BoxMessage {
  /** The text and the chips as they stood in the box, to put them back when it does not go. */
  readonly typed: string;
  readonly items: readonly Attached[];
  /** What goes: the mentions' links in place of their labels, the pictures numbered 1..K, the files named. */
  readonly text: string;
  readonly images: readonly ChatHostImage[];
}

/** What a send came from: ↑, a recording's Send now, or what a touch and hold on ↑ offers. */
export type SentBy = "key" | "voice" | "hold";

/** What a box's owner does with it. */
export interface MessageBoxHandle {
  /** The text in it now, also what was put in it a moment ago and is not drawn yet. */
  readonly text: () => string;
  /** Other text in it, with the caret at `caret`. */
  readonly put: (text: string, caret?: number) => void;
  /** A message in front of what it holds, with its pictures and files. */
  readonly take: (message: Returned) => void;
  /** What was said, at the caret; with `send` it goes at once. */
  readonly hear: (words: string, send: boolean) => void;
  readonly send: (by: SentBy) => void;
  /** Brings the keyboard up for it. */
  readonly focus: () => void;
  /** Says under what is above the box what went wrong; null: nothing did. */
  readonly say: (problem: string | null) => void;
}

export function MessageBox({
  ref,
  client,
  kind,
  voiceKey,
  title,
  text,
  onText,
  links,
  menuOf,
  mentionsOnly = false,
  to = null,
  namesChats = false,
  place,
  onLate,
  secrets = true,
  admit,
  quick,
  below,
  gutter = 0,
  panelHeight: told,
  startsTaller,
  label,
  placeholder,
  sendLabel = "Send",
  testID,
  downOnSend = false,
  onSend,
  onQuick,
  onSpoken,
  settings,
  stop = null,
  hold,
  chips,
  keys,
  top,
  children,
}: {
  readonly ref: Ref<MessageBoxHandle>;
  readonly client: AppClient;
  /** Which box it is, in its jump reports (`boxJumps.ts`) and in its panels' words. */
  readonly kind: "chat" | "workbench" | "thread" | "agent" | "question";
  /** The recordings of this box: the same for every screen of one chat or thread (`VoiceOwner`). */
  readonly voiceKey: () => string;
  /** What it writes to, for the other boxes while this one records. */
  readonly title: string;
  /** Its text, which its owner keeps. */
  readonly text: string;
  readonly onText: (text: string) => void;
  /** What each mention's label in the text stands for (`mentionLabels.ts`): the message goes out with the links. */
  readonly links: Map<string, string>;
  /** The chat whose files and extensions `@` offers, and its commands `/`; null: none of these. */
  readonly menuOf: NativeChat | null;
  /** No commands: its text is not run as one. */
  readonly mentionsOnly?: boolean;
  /** The chat that gets what is written; null while it has no id. */
  readonly to?: ThreadId | null;
  /** `@` offers the other chats too: who gets the message is told which ones it names. */
  readonly namesChats?: boolean;
  /** Its pictures and files; null: it takes none, and has no ＋. */
  readonly place: BoxPlace | null;
  /** Pictures chosen for it that came with the box gone from the screen, or another chat's in its place. */
  readonly onLate?: (pictures: Returned) => void;
  /** ＋ offers a secret. False for a chat whose program would not put the value in its placeholder's place. */
  readonly secrets?: boolean;
  /** The pictures of `picked` that may join what it holds, and what is said when some may not. */
  readonly admit?: {
    readonly of: (
      held: readonly Attached[],
      picked: readonly PickedImage[],
    ) => readonly PickedImage[];
    readonly refusal: string;
  };
  /** ⚡: what was sent here before, oldest first (null: no such list); absent: it has no ⚡. */
  readonly quick?: { readonly sent: readonly string[] | null };
  /** The room between the bottom of the view it is in and the window's (`useRoomBelow`). */
  readonly below?: SharedValue<number>;
  /** The empty room at each side of it in a wide view: a panel in the keyboard's place fills it too. */
  readonly gutter?: number;
  /** Set to how tall that panel is, frame by frame, for what stands beside the box. */
  readonly panelHeight?: SharedValue<number>;
  /** Set, before anything is drawn, to what the text it opens with adds to a box of one line. */
  readonly startsTaller?: RefObject<number>;
  readonly label: string;
  readonly placeholder: string;
  readonly sendLabel?: string;
  readonly testID?: string;
  /**
   * A send puts the keyboard, or the panel in its place, away, where a message opens another screen: a box left
   * focused got the keyboard back when the reader swiped back to it, and the thread they came from jumped up for it
   * mid-swipe.
   */
  readonly downOnSend?: boolean;
  /** The message left the box. One that does not go is put back by the owner, who knows where when the box is gone. */
  readonly onSend: (message: BoxMessage, by: SentBy) => void;
  /** A quick prompt, sent at once, beside what the box holds. */
  readonly onQuick?: (prompt: string) => void;
  /** A recording's words, which come seconds after it ended: the box may be gone by then. */
  readonly onSpoken: (words: string, send: boolean) => void;
  /** ＋'s row for the chat's settings, and which it has; absent: no such row. */
  readonly settings?: { readonly detail: string; readonly onOpen: () => void };
  /** With nothing typed ↑ is ■ (omp works). */
  readonly stop?: { readonly stopping: boolean; readonly run: () => void } | null;
  /** What a touch and hold on ↑ does. */
  readonly hold?: { readonly hint: string; readonly run: () => void };
  /** Beside ＋: what the owner names there. */
  readonly chips?: ReactNode;
  /** Left of the mic: the owner's keys. */
  readonly keys?: ReactNode;
  /** Above the box, over what it says itself. */
  readonly top?: ReactNode;
  /** The owner's sheets. */
  readonly children?: ReactNode;
}) {
  // The box as it is now, ahead of what is drawn: a recording's words and a picked photo come seconds later, and a
  // selection event can come before the field draws the text it is about.
  const textNow = useRef(text);
  const drawnText = useRef(text);
  // Where the caret is (the `/` and `@` menu reads it), and where a chosen row puts it, held for one change.
  const [caret, setCaret] = useState(text.length);
  const [placeCaret, setPlaceCaret] = useState<{ start: number; end: number } | null>(null);
  const caretNow = useRef(caret);
  caretNow.current = caret;
  if (drawnText.current !== text) {
    drawnText.current = text;
    if (textNow.current !== text) {
      // Its owner's: the kept text was read, or another device changed it.
      textNow.current = text;
      caretNow.current = text.length;
      if (caret !== text.length) setCaret(text.length);
    }
  }
  function write(next: string) {
    textNow.current = next;
    onText(next);
  }
  /** Other text, with the caret put at `at` in the field. */
  function writeAt(next: string, at: number) {
    write(next);
    caretNow.current = at;
    setCaret(at);
    setPlaceCaret({ start: at, end: at });
  }
  /**
   * A saved secret's placeholder or a picture's marker, in the box where the caret is now: a picture comes seconds after
   * Photos was tapped (a large or iCloud one), and the box as it was then lost what was typed meanwhile (the simulator's
   * f2-attach flow, 2026-12-20).
   */
  function insertAtCaret(inserted: string) {
    const current = textNow.current;
    const at = Math.min(caretNow.current, current.length);
    writeAt(current.slice(0, at) + inserted + current.slice(at), at + inserted.length);
  }
  const [secret, setSecret] = useState(false);
  /** Recent recordings, from ＋'s panel while voice input is on. */
  const [recent, setRecent] = useState(false);
  const voiceOn = voiceUsable(useVoiceSettings(client));
  const menu = useBoxMenu(menuOf, text, caret, links, { client, mentionsOnly, to, namesChats });
  useDrawn("message box");
  useWaitProbe(
    client,
    `box: ${menu.trigger?.kind === "command" ? "/ commands" : "@ files"}`,
    menu.trigger !== null && menu.loading && menu.rows.length === 0,
    "chat",
  );
  function choose(row: MenuRow) {
    if (menu.trigger === null) return;
    void Haptics.selectionAsync();
    const chosen = chooseRow(text, menu.trigger, row, links);
    const next = shortenMentions(chosen.text, chosen.caret, links);
    writeAt(next.text, next.caret);
  }
  // Pointers stay one piece (`wholePointers.ts`): where the caret was last, so an arrow steps over a pointer rather than
  // into it.
  const lastCaret = useRef<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** A problem only Settings can solve (the camera refused): while it is the one shown, it offers Open Settings. */
  const [settingsProblem, setSettingsProblem] = useState<string | null>(null);
  useBoxSized();
  // The ⚡ panel or ＋'s attach panel, in the keyboard's place: open, the keyboard goes; the box focused again, it goes.
  // While the keyboard comes back it stays (`closing`), shrinking as the keyboard rises, so the box does not move
  // (`panelStyle`); `shownPanel` is what it shows meanwhile.
  const [panel, setPanel] = useState<"quick" | "attach" | "voice" | null>(null);
  const shownPanel = useRef<"quick" | "attach" | "voice">("quick");
  if (panel !== null) shownPanel.current = panel;
  /** Whether the keyboard was up when recording began: it comes back when the recording ends. */
  const voiceFromKeyboard = useRef(false);
  // While this box records, it shows the recording in place of its text and keys (`RecordingLine`, `RecordingKeys`).
  const titleNow = useRef(title);
  titleNow.current = title;
  const keyNow = useLatest(voiceKey);
  const [voiceOwner] = useState(
    (): VoiceOwner => ({
      key: keyNow,
      get title() {
        return titleNow.current;
      },
    }),
  );
  const recording = useRecordingHere(client, voiceOwner);
  const [closing, setClosing] = useState(false);
  // The panel glides down after it was left without the keyboard (`leavePanel`): it stays drawn until it is gone, as the
  // keyboard does, or the box fell its whole height in one frame (306 pt when a recording from an idle box ended, the
  // box-jump detector on the test iPhone, 2026-12-08).
  const [leaving, setLeaving] = useState(false);
  const field = useRef<TextInputInstance>(null);
  // How far the box's text has scrolled, for the chips behind it (`BoxMarks`).
  const [boxScroll, setBoxScroll] = useState(0);
  // The input's height: its text's (24 to 160 pt), eased over 160 ms after the first measure. A box that dropped four
  // lines in one frame after a send was a box-jump report (57 pt, 2026-12-02).
  const inputHeight = useSharedValue(INPUT_MIN);
  const measured = useRef(false);
  const fitInput = (content: number): number => {
    const next = Math.min(Math.max(content, INPUT_MIN), INPUT_MAX);
    if (!measured.current) {
      measured.current = true;
      inputHeight.value = next;
    } else inputHeight.value = withTiming(next, { duration: 160 });
    return next;
  };
  // A box that opens with a kept text is as tall as that from the start: told of by `onLayout`, which waits its turn
  // among all else a launch does, it showed one line of the text for up to 0.3 s and then grew, the chat with it.
  const wholeText = useRef<ComponentRef<typeof Text>>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, before anything is drawn
  useLayoutEffect(() => {
    const height = wholeText.current?.getBoundingClientRect().height ?? 0;
    if (height === 0) return;
    const drawn = fitInput(height);
    if (startsTaller !== undefined) startsTaller.current = drawn - INPUT_MIN;
  }, []);
  const inputHeightStyle = useAnimatedStyle(() => ({ height: inputHeight.value }));
  // Where the box moves by itself, reported to the server (`boxJumps.ts`), with what was done on it just before.
  // The panel's height now (set below): what it adds under the box is a move the detector expects, as the keyboard's.
  const ownPanel = useSharedValue(0);
  const panelHeight = told ?? ownPanel;
  const insets = useSafeAreaInsets();
  // The room under the box follows the keyboard frame by frame: the larger of the keyboard and the home indicator,
  // plus `UNDER`, with no step when the keyboard is announced (`keyboard.ts`).
  const bottomInset = boxHome(insets.bottom);
  const room = useKeyboardRoom(bottomInset, UNDER, below);
  const keysPull = useKeysPull();
  useOwnKeyboardKey();
  const jumps = useBoxJumps(client, kind, room.under, panelHeight);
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
  // Another field took the keyboard (a question's card over the box): the panel gives it its place, as it does this
  // box's. It stayed open under it, and was back when the keyboard went. A keyboard of another part of the window (the
  // chat list's search) never takes its place: waiting for it, the box rose over that keyboard and then fell behind it.
  const sight = useContext(SightContext);
  const keyboardHere = useKeyboardHere();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `closePanel` is of this drawing, as `panel` is
  useEffect(() => {
    if (panel !== "quick" && panel !== "attach") return;
    const watch = Keyboard.addListener("keyboardWillShow", () => {
      if (!sight.now()) return;
      if (keyboardHere()) closePanel();
      else leavePanel();
    });
    return () => watch.remove();
  }, [panel, sight, keyboardHere]);
  /** ⚡ or ＋: its panel in the keyboard's place, or, open already, back to the keyboard. */
  function togglePanel(which: "quick" | "attach") {
    void Haptics.selectionAsync();
    jumps.tag(panel === which ? `${which}-close` : `${which}-open`);
    if (panel === which) {
      closePanel();
      field.current?.focus();
      return;
    }
    Keyboard.dismiss();
    setPanel(which);
  }
  /** The panel goes without the keyboard: what its row opens takes the screen. */
  function leavePanel() {
    setPanel(null);
    setClosing(false);
    setLeaving(true);
    panelOpen.value = withTiming(0, PANEL_TIMING, (finished) => {
      if (finished) runOnJS(setLeaving)(false);
    });
  }
  /** A prompt or an earlier message, put in the box to change before sending. */
  function putQuick(prompt: string) {
    const current = textNow.current;
    const words = shortenMentions(prompt, 0, links).text;
    write(current.trim() === "" ? words : `${current.trimEnd()} ${words}`);
    closePanel();
    field.current?.focus();
  }
  // Kept with the text, while other chats are looked at and after iOS ended the app (`boxAttachments`).
  const attached = useSyncExternalStore(boxAttachments.subscribe, () => heldNow());
  const placeNow = useRef(place);
  placeNow.current = place;
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  function heldNow(): readonly Attached[] {
    return place === null ? NOTHING : boxAttachments.of(place.box);
  }
  function changeHeld(next: (now: readonly Attached[]) => readonly Attached[]) {
    if (place === null) return;
    jumps.tag("pictures");
    boxAttachments.change(place.box, next);
  }
  usePicturesAhead(
    client,
    useMemo(
      () => attached.flatMap((each) => (each.kind === "image" ? [each.picked.image] : [])),
      [attached],
    ),
  );
  /**
   * How far the panel is open: it opens when no keyboard leaves room for it, and closes after, over the keyboard's
   * own time and curve (iOS's keyboard takes about 250 ms, easing out), so the box glides as it does with the keyboard:
   * at 160 ms the box moved up to 71 pt in a frame (box-jump detector, 2026-12-02).
   */
  const panelOpen = useSharedValue(0);
  useEffect(() => {
    if (panel === null) return;
    // Opened again while the last one glided away or gave way to the keyboard: that is over.
    setLeaving(false);
    setClosing(false);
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
      field.current?.focus();
    } else leavePanel();
  }, [recording]);
  // The panel is gone once the keyboard stands in all of its place, by the height the box goes by: iOS's word that it is
  // up came before that height on a busy device, and a keyboard that took longer than expected found the panel gone. The
  // box fell the panel's whole height, behind the keyboard, and leapt back (324, 336 and 489 pt; the robot on an iPhone
  // and an iPad, 2026-12-28).
  const { state: keyboardState } = useKeyboardNow();
  function placeTaken() {
    setClosing(false);
    panelOpen.value = 0;
  }
  useAnimatedReaction(
    () => closing && tookPlace(keyboardState.value, room.height.value, panelHeight.value),
    (taken, was) => {
      if (taken && !was) runOnJS(placeTaken)();
    },
    [closing],
  );
  // None comes (one of the device's own, one that floats): the panel glides down, as with nothing to follow.
  // biome-ignore lint/correctness/useExhaustiveDependencies: waits once for each time the panel closes
  useEffect(() => {
    if (!closing) return;
    let late = setTimeout(leavePanel, COMES_MS);
    const comes = Keyboard.addListener("keyboardWillShow", () => {
      clearTimeout(late);
      late = setTimeout(leavePanel, RISES_MS);
    });
    return () => {
      comes.remove();
      clearTimeout(late);
    };
  }, [closing]);
  // The panel takes the room the keyboard leaves, so the box stays where it is.
  useAnimatedReaction(
    () =>
      panelRoom(
        { full: room.full.value, now: room.height.value },
        bottomInset,
        below?.value ?? 0,
        panelOpen.value,
      ),
    (height) => {
      panelHeight.value = height;
    },
  );
  // A chat's text goes on under its box: from the lower part of the box down the page stands before it, or halves of
  // lines showed between the box and the keyboard, and at the screen's foot.
  const footStyle = useAnimatedStyle(() => ({
    height:
      FOOT_IN_BOX +
      panelHeight.value +
      Math.max(bottomInset - (below?.value ?? 0) - room.height.value, 0) +
      UNDER,
  }));
  // The panel is solid, as the keyboard it stands for: it spans the screen's width and reaches its bottom edge, over
  // the room the box keeps under itself for the home indicator, so nothing of the chat shows through (2026-12-07: the
  // ＋ panel's rows were drawn over the transcript).
  const panelStyle = useAnimatedStyle(() => {
    const home = Math.max(bottomInset - (below?.value ?? 0) - room.height.value, 0);
    const under = panelHeight.value > 0 ? home + UNDER : 0;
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
   * Pictures into the box as they are, each named at the caret by its marker (`[Image #N, WxH]`), as the web's box does;
   * their keys there. A picture comes seconds after it was chosen: with another chat shown by then it goes the way of what
   * comes back. Put into the box that was gone it had no marker in the text, and a picture without one is not sent.
   */
  function addImages(picked: readonly PickedImage[]): string[] {
    const held = heldNow();
    const images = admit === undefined ? picked : admit.of(held, picked);
    if (admit !== undefined && images.length < picked.length) setProblem(admit.refusal);
    if (images.length === 0) return [];
    const first = held.filter((each) => each.kind === "image").length + 1;
    const added = images.map((picked): Attached => ({ kind: "image", key: attachedKey(), picked }));
    if ((gone.current || placeNow.current !== place) && onLate !== undefined) {
      onLate({ text: markersFor("", 1, images).trim(), attached: added });
      return [];
    }
    changeHeld((list) => [...list, ...added]);
    insertAtCaret(
      markersFor(
        textNow.current.slice(0, Math.min(caretNow.current, textNow.current.length)),
        first,
        images,
      ),
    );
    return added.map((each) => each.key);
  }

  async function attachPictures(from: "library" | "camera") {
    setProblem(null);
    try {
      addImages(await pickImages(from));
    } catch (error) {
      const words = say(error);
      setProblem(words);
      setSettingsProblem(error instanceof CameraRefused ? words : null);
    }
  }

  // The chat's folder its files go up into, and where they show meanwhile.
  const filesTo = takesFiles(place) ? place : null;
  async function attachFrom(chat: FilesChat) {
    setProblem(null);
    try {
      const files = await pickFiles();
      if (files.length > 0) await attachFiles(client, chat, files);
    } catch (error) {
      setProblem(say(error));
    }
  }

  /**
   * Takes an attachment out of the box: a picture's marker goes with it and the later ones move up a number; an
   * uploaded file goes from the chat's folder to the trash.
   */
  function detach(item: Attached) {
    if (item.kind === "image") {
      const gone =
        heldNow()
          .filter((each) => each.kind === "image")
          .findIndex((each) => each.key === item.key) + 1;
      // Only spaces left once the last marker went: the box is empty again, its placeholder back.
      const next = renumberImageMarkers(textNow.current, (n) =>
        n === gone ? null : n > gone ? n - 1 : n,
      );
      write(next.trim() === "" ? "" : next);
    }
    changeHeld((list) => list.filter((each) => each.key !== item.key));
    if (item.kind === "file" && item.done && item.folder !== null)
      void client
        .port(WorkspaceFilesPort)
        .trash({ folder: item.folder, path: WorkspaceRelativePath.parse(item.name) })
        .catch(() => undefined);
  }

  const [late] = useState(() => new LateCorrection());
  function send(by: SentBy) {
    const value = textNow.current;
    // A file that did not get there stays in the box, to be tried again.
    const items = heldNow().filter((each) => each.kind === "image" || each.failed === null);
    if (value.trim() === "" && items.length === 0) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    jumps.tag("send");
    if (downOnSend) {
      field.current?.blur();
      if (panel === "quick" || panel === "attach") leavePanel();
    }
    // As omp's terminal sends (`imageMarkers.ts`): a picture whose marker was deleted stays behind, the others go
    // numbered 1..K in the text.
    const pictures = items.flatMap((each) => (each.kind === "image" ? [each.picked.image] : []));
    const compacted = compactImageMarkers(value, pictures.length);
    const images = compacted.keep.flatMap((at) => pictures[at] ?? []);
    const files = items.flatMap((each) =>
      each.kind === "file" && each.done
        ? [{ name: each.name, size: each.said ?? sizeText(each.size) }]
        : [],
    );
    late.took(value, downOnSend);
    write("");
    changeHeld((now) => now.filter((each) => !items.some(({ key }) => key === each.key)));
    setProblem(null);
    // The labels the box showed go out as their links again, which the extension reads.
    const words = withAttached(expandMentions(compacted.text, links), files);
    onSend({ typed: value, items, text: words, images }, by);
  }

  // Send now, with a file still on its way: the message waits for it, as the Send button does. It went without the file
  // before, whose chip was gone with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: sends once, when the last file is there or has failed
  useEffect(() => {
    if (!sendsOnceThere || uploading) return;
    setSendsOnceThere(false);
    if (attached.some((each) => each.kind === "file" && each.failed !== null))
      setProblem("Could not send yet. A file was not uploaded.");
    else send("voice");
  }, [sendsOnceThere, uploading]);

  // Its owner's calls, which reach the box as it is then: one handle for as long as the box is there.
  const latest = {
    take(message: Returned) {
      const back = inFront(message, textNow.current);
      write(shortenMentions(back.text, 0, links).text);
      changeHeld((now) => [...back.attached, ...now]);
    },
    hear(words: string, andSend: boolean) {
      const next = spokenAt(textNow.current, caretNow.current, words);
      writeAt(next.text, next.caret);
      if (!andSend) return;
      if (uploading) setSendsOnceThere(true);
      else send("voice");
    },
    put(next: string, at?: number) {
      write(next);
      if (at !== undefined) setCaret(at);
    },
    send,
  };
  const now = useRef(latest);
  now.current = latest;
  useImperativeHandle(
    ref,
    () => ({
      text: () => textNow.current,
      put: (next, at) => now.current.put(next, at),
      take: (message) => now.current.take(message),
      hear: (words, andSend) => now.current.hear(words, andSend),
      send: (by) => now.current.send(by),
      focus: () => field.current?.focus(),
      say: setProblem,
    }),
    [],
  );
  const stops = stop !== null && !typed;
  const enabled = stops || (typed && !uploading);

  return (
    <Animated.View style={[styles.wrap, room.homeStyle]} pointerEvents="box-none">
      {kind === "chat" ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.foot, { left: -gutter, right: -gutter }, footStyle]}
        />
      ) : null}
      {/* A chat's stands over its cards, too (`ChatScreen`). */}
      {kind === "chat" ? null : <KeyboardKey bottom="100%" />}
      <InKeyboardsPlace.Provider value={panel !== null}>{top}</InKeyboardsPlace.Provider>
      <RecordingElsewhere client={client} owner={voiceOwner} />
      {sendsOnceThere ? (
        <Text style={styles.waits} onPress={() => setSendsOnceThere(false)}>
          Sends when the file is uploaded. Tap to keep the message in the box.
        </Text>
      ) : null}
      <RecoveredRecording client={client} onText={(words) => onSpoken(words, false)} />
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
          <SidewaysScroll
            automaticallyAdjustsScrollIndicatorInsets={false}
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
                      item.failed === null ? item.name : `Could not send ${item.name}. Try again`
                    }
                    disabled={item.failed === null || filesTo === null}
                    onPress={() => {
                      setProblem(null);
                      if (filesTo !== null) void sendAttached(client, filesTo, item);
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
                        ? "Could not send. Tap to try again"
                        : item.done
                          ? (item.said ?? sizeText(item.size))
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
          </SidewaysScroll>
        )}
        {/* The box's height eases to its text's, so it shrinks over a few frames after a send rather than at once. */}
        <Animated.View style={inputHeightStyle}>
          {/* The text's own height, laid out unseen in the field's font and width: a field whose height is set from
              outside no longer reports its content's size, so the box stayed one line (2026-12-04). A last empty line
              counts as a line. */}
          <Text
            ref={wholeText}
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
                known={links.keys()}
                textStyle={styles.input}
                offset={boxScroll}
              />
              <TextInput
                ref={field}
                onFocus={closePanel}
                style={[styles.input, styles.inputFill]}
                value={text}
                onScroll={({ nativeEvent }) => setBoxScroll(nativeEvent.contentOffset.y)}
                onChangeText={(next) => {
                  if (textNow.current === "" && late.is(next)) return;
                  smoothKey();
                  setProblem(null);
                  const kept = keptEdit(textNow.current, next, links.keys());
                  if (kept === null) write(next);
                  else writeAt(kept.text, kept.caret);
                }}
                selection={placeCaret ?? undefined}
                onSelectionChange={({ nativeEvent }) => {
                  const { start, end } = nativeEvent.selection;
                  const snapped = snappedSelection(
                    start,
                    end,
                    textNow.current,
                    links.keys(),
                    lastCaret.current,
                  );
                  lastCaret.current = snapped.end;
                  setCaret(snapped.end);
                  if (snapped.start !== start || snapped.end !== end) setPlaceCaret(snapped);
                  else if (placeCaret !== null) setPlaceCaret(null);
                }}
                placeholder={placeholder}
                placeholderTextColor={colors.muted}
                multiline
                accessibilityLabel={label}
                testID={testID}
              />
            </>
          )}
        </Animated.View>
        {recording ? (
          <View style={styles.bar}>
            <RecordingKeys
              client={client}
              owner={voiceOwner}
              onText={onSpoken}
              keyStyle={boxKey.key}
            />
          </View>
        ) : (
          <View style={styles.bar} {...keysPull}>
            {place === null ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={panel === "attach" ? "Close attachments" : "Attach"}
                onPress={() => togglePanel("attach")}
                hitSlop={8}
                style={({ pressed }) => [boxKey.key, styles.plus, pressed && boxKey.pressed]}
              >
                <Icon name={panel === "attach" ? "xmark" : "plus"} size={16} color={colors.text} />
              </Pressable>
            )}
            <View style={styles.beside}>{chips}</View>
            {/* Every key keeps its place: ⚡ and Send/Stop always at the end; the owner's keys and the mic in places of
                their own to their left, left empty when not offered, so neither moves the others when a reply starts or
                voice input's settings arrive. */}
            {keys}
            {voiceOn ? (
              <MicButton
                client={client}
                owner={voiceOwner}
                style={[boxKey.key, boxKey.quiet]}
                onStart={() => {
                  jumps.tag("voice");
                  // The big voice display takes the keyboard's place, so the box stays where it is.
                  voiceFromKeyboard.current = Keyboard.isVisible();
                  Keyboard.dismiss();
                  setPanel("voice");
                }}
                onText={onSpoken}
              />
            ) : (
              <View style={boxKey.key} />
            )}
            {quick === undefined ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={panel === "quick" ? "Close quick prompts" : "Quick prompts"}
                onPress={() => togglePanel("quick")}
                hitSlop={8}
                style={({ pressed }) => [boxKey.key, boxKey.quiet, pressed && boxKey.pressed]}
              >
                <Icon
                  name={panel === "quick" ? "keyboard" : "bolt.fill"}
                  size={14}
                  color={colors.text}
                />
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={stops ? "Stop" : sendLabel}
              disabled={!enabled}
              onPress={() => (stops ? stop.run() : send("key"))}
              onLongPress={stops ? undefined : hold?.run}
              accessibilityHint={stops ? undefined : hold?.hint}
              hitSlop={8}
              style={({ pressed }) => [
                boxKey.key,
                stops ? styles.stop : enabled ? styles.go : boxKey.quiet,
                pressed && boxKey.pressed,
              ]}
            >
              {stops && stop.stopping ? (
                <ActivityIndicator size="small" color={colors.background} />
              ) : (
                <Icon
                  name={stops ? "stop.fill" : "arrow.up"}
                  size={stops ? 13 : 16}
                  color={stops ? colors.background : enabled ? colors.onAccent : colors.muted}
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
            <QuickPanel
              history={quick?.sent ?? null}
              nothing={`No messages sent in this ${kind === "thread" ? "thread" : "chat"} yet.`}
              onSend={(prompt) => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setProblem(null);
                if (downOnSend) leavePanel();
                onQuick?.(prompt);
              }}
              onPut={putQuick}
            />
          ) : (
            <AttachPanel
              attachedKeys={new Set(attached.map((each) => each.key))}
              onPhoto={(picture) => addImages([picture])[0] ?? null}
              onRemove={(key) => {
                const item = heldNow().find((each) => each.key === key);
                if (item !== undefined) detach(item);
              }}
              onCamera={() => void attachPictures("camera")}
              onLibrary={() => void attachPictures("library")}
              {...(filesTo === null
                ? {}
                : {
                    files: {
                      detail: `Put a file in ${kind === "thread" ? "its" : "this"} chat's folder for the agent`,
                      onPick: () => void attachFrom(filesTo),
                    },
                  })}
              {...(secrets
                ? {
                    onSecret: () => {
                      leavePanel();
                      setSecret(true);
                    },
                  }
                : {})}
              {...(voiceOn
                ? {
                    onRecent: () => {
                      leavePanel();
                      setRecent(true);
                    },
                  }
                : {})}
              {...(settings === undefined
                ? {}
                : {
                    settings: {
                      detail: settings.detail,
                      onOpen: () => {
                        leavePanel();
                        settings.onOpen();
                      },
                    },
                  })}
            />
          )}
        </Animated.View>
      ) : null}
      {place === null ? null : (
        <>
          <RecentRecordings
            client={client}
            visible={recent}
            onClose={() => setRecent(false)}
            onInsert={(words) => onSpoken(words, false)}
          />
          <AddSecretSheet
            client={client}
            visible={secret}
            onClose={() => setSecret(false)}
            intro="The placeholder is inserted in your message at the cursor."
            onSaved={(saved) => {
              if (saved.placeholder !== null) insertAtCaret(saved.placeholder);
            }}
          />
        </>
      )}
      {children}
    </Animated.View>
  );
}

/** The room at each side of the box. */
export const BOX_SIDE = 10;
/** The room between the box's rows (`wrap`'s gap); a panel in the keyboard's place cancels it above itself. */
const ROW_GAP = 4;

/** A key of the box's row, as its owner's keys are drawn too; an empty one keeps its place. */
export const boxKey = StyleSheet.create({
  key: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  quiet: { backgroundColor: colors.border },
  pressed: { opacity: 0.6 },
});

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: BOX_SIDE, paddingTop: 6, gap: ROW_GAP },
  foot: { position: "absolute", bottom: 0, backgroundColor: colors.background },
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
  /** The chips have the room between the keys. */
  beside: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  plus: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  go: { backgroundColor: colors.accent },
  stop: { backgroundColor: colors.text },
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
