/**
 * What the phone's message box is drawn with and nobody looks at here: its views, its movements, its sheets. What holds
 * or brings words, pictures and files is the app's own. (In a process of its own: `boxesAtRandom.test.ts`.)
 */
import { mock } from "bun:test";
import { createContext } from "react";

const nothing = () => null;
const still = () => undefined;
const moving = (value: unknown) => ({ value });

/** iOS's sheet of choices, as it was shown last. */
export const sheet: { shown: { options: readonly string[]; picks(at: number): void } | null } = {
  shown: null,
};
/** What the person picks in Photos or Files next, and how long that takes. */
export const picker = {
  afterMs: 0,
  picture: null as { readonly data: string } | null,
  file: null as { readonly uri: string; readonly name: string; readonly size: number } | null,
};
const picked = async <T>(what: T): Promise<T> => {
  const { afterMs } = picker;
  await new Promise((there) => setTimeout(there, afterMs));
  return what;
};

const modules: Readonly<Record<string, object>> = {
  "react-native": {
    ActivityIndicator: nothing,
    Alert: { alert: still },
    AppState: { currentState: "active", addEventListener: () => ({ remove: still }) },
    Image: nothing,
    Keyboard: {
      addListener: () => ({ remove: still }),
      dismiss: still,
      isVisible: () => false,
    },
    Linking: { openSettings: async () => undefined },
    Platform: { OS: "ios" },
    Pressable: nothing,
    Share: nothing,
    useWindowDimensions: nothing,
    StyleSheet: { create: (styles: unknown) => styles },
    Text: nothing,
    TextInput: nothing,
    View: nothing,
  },
  "react-native-reanimated": {
    default: { View: nothing },
    Easing: { bezier: still },
    runOnJS: (run: unknown) => run,
    useAnimatedReaction: still,
    useAnimatedStyle: () => ({}),
    useSharedValue: moving,
    withTiming: (to: unknown) => to,
  },
  "react-native-safe-area-context": { useSafeAreaInsets: () => ({ bottom: 34 }) },
  "expo-haptics": {
    ImpactFeedbackStyle: {},
    NotificationFeedbackType: {},
    impactAsync: async () => undefined,
    notificationAsync: async () => undefined,
    selectionAsync: async () => undefined,
  },
  "expo-document-picker": {
    getDocumentAsync: async () => {
      const { file } = picker;
      return picked(file === null ? { canceled: true } : { canceled: false, assets: [file] });
    },
  },
  "expo-image-picker": {
    launchImageLibraryAsync: async () => {
      const { picture } = picker;
      const asset = picture && { uri: picture.data, width: 10, height: 10 };
      return picked(asset === null ? { canceled: true } : { canceled: false, assets: [asset] });
    },
  },
  "expo-image-manipulator": {
    SaveFormat: {},
    ImageManipulator: {
      manipulate: (base64: string) => ({
        renderAsync: async () => ({
          saveAsync: async () => ({ base64, uri: "file:///picked", width: 10, height: 10 }),
        }),
      }),
    },
  },
};
const ours: Readonly<Record<string, object>> = {
  actionSheet: {
    showSheet: ({ options }: { options: readonly string[] }, picks: (at: number) => void) => {
      sheet.shown = { options, picks };
    },
  },
  AddSecretSheet: { AddSecretSheet: nothing },
  AttachPanel: { AttachPanel: nothing },
  BoxMenuPanel: { BoxMenuPanel: nothing },
  boxJumps: { useBoxJumps: () => ({ ref: null, onLayout: still, tag: still }) },
  boxMarks: { BoxMarks: nothing },
  chrome: { Icon: nothing },
  diagnostics: { crumb: still, notePlace: still, noteStep: still },
  inView: { SightContext: createContext({ now: () => true }) },
  KeyboardArea: { useKeyboardHere: () => () => true },
  KeyboardKey: { KeyboardKey: nothing, useOwnKeyboardKey: still },
  KeyboardNow: { useKeyboardNow: () => ({ state: moving(0) }) },
  keyboard: {
    boxHome: () => 12,
    useKeyboardRoom: () => ({ full: moving(0), height: moving(0), homeStyle: {}, under: {} }),
  },
  keyboardPull: { useKeysPull: () => ({}) },
  ModelChip: { ModelChip: nothing },
  ModelSheet: { ModelSheet: nothing },
  SendLaterSheet: { SendLaterSheet: nothing },
  QueueRows: { RowsAbove: nothing },
  QuickPanel: { QuickPanel: nothing },
  Sheet: { Sheet: nothing, SheetHead: nothing },
  sideSwipeScroll: { SidewaysScroll: nothing },
  smoothness: { smoothKey: still },
  theme: { colors: {} },
  threadMarks: { KindMark: nothing },
  VoiceControls: {
    MicButton: nothing,
    RecentRecordings: nothing,
    RecordingElsewhere: nothing,
    RecordingKeys: nothing,
    RecordingLine: nothing,
    RecoveredRecording: nothing,
    useRecordingHere: () => false,
    VoicePanel: nothing,
  },
  voice: { voiceUsable: () => false },
};
const shared: Readonly<Record<string, object>> = {
  "voice/settings": { useVoiceSettings: nothing },
};
for (const [name, is] of Object.entries(modules)) mock.module(name, () => is);
for (const [name, is] of Object.entries(ours)) mock.module(`../../src/${name}`, () => is);
for (const [name, is] of Object.entries(shared)) mock.module(`../../../ui/src/${name}`, () => is);
