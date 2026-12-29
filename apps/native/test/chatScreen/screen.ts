/** The whole chat screen on a stand-in iPhone (`phone.ts`), with rows of heights the test says. */
import { jest, mock } from "bun:test";
// @ts-expect-error jsdom carries no types here.
import { JSDOM } from "jsdom";
import {
  act,
  type ComponentType,
  createContext,
  createElement,
  forwardRef,
  type ReactNode,
} from "react";
import "../fakeFiles";
import { buttons, drew, nextPicture, phone, ScrollView, tells, type, View } from "./phone";

const PICTURE_MS = 16;
const BOX = 88;

export interface Row {
  readonly kind: "entry";
  readonly key: string;
  readonly entry: { readonly type: "model_change"; readonly id: string };
}
const heights = new Map<string, number>();
/** A row of that height. */
export function row(height: number): Row {
  const key = `row ${heights.size + 1}`;
  heights.set(key, height);
  return { kind: "entry", key, entry: { type: "model_change", id: key } };
}
export const rows = (count: number): readonly Row[] =>
  Array.from({ length: count }, (_, at) => row(60 + (at % 5) * 90));
/** The row with another height, to be drawn anew. */
export function resized(was: Row, height: number): Row {
  heights.set(was.key, height);
  return { ...was };
}

const nothing = () => null;
const through = ({ children }: { readonly children?: ReactNode }) => children ?? null;
const off = () => () => {};
const context = () => createContext(null);
const value = (of: unknown) => ({ value: of });
const chats = new Map<string, object>();
/** What the screen gave to the parts around the list. */
const parts = { sending: () => {}, clock: () => {} };

const modules: Readonly<Record<string, object>> = {
  "expo-haptics": { impactAsync: async () => {}, ImpactFeedbackStyle: {} },
  "react-native-gesture-handler": { GestureDetector: through },
  "react-native-reanimated": {
    default: { View },
    useAnimatedStyle: () => ({}),
    useDerivedValue: () => value(0),
    useSharedValue: value,
  },
  "react-native-safe-area-context": {
    useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
  },
  "@omp-app/client": { timed: (_name: string, work: () => unknown) => work() },
};
const ours: Readonly<Record<string, object>> = {
  appTimes: { stepDone: () => {} },
  boxAttachments: { boxAttachments: { beginNewChat: () => [] }, NEW_CHAT_BOX: "" },
  boxBack: { backToBox: () => {} },
  boxFiles: { sendEach: async () => {} },
  ChatPills: { ChatPills: nothing },
  ChatTop: { ChatTop: nothing },
  ClockTap: {
    ClockTap: ({ onTap }: { readonly onTap: () => void }) => {
      parts.clock = onTap;
      return null;
    },
  },
  Composer: {
    Composer: ({ onSending }: { readonly onSending: () => void }) => {
      parts.sending = onSending;
      return createElement(View, { style: { height: BOX } });
    },
  },
  chat: {
    FILL_WINDOW_BYTES: 1,
    SLOW_FILL_WINDOW_BYTES: 1,
    NativeChat: class {
      constructor(_client: unknown, { threadId }: { readonly threadId: string }) {
        Object.assign(this, chats.get(threadId));
      }
    },
  },
  chatActions: { chatActions: () => [] },
  chatCache: { chatCache: nothing },
  chatName: { useChatName: () => "" },
  chatThumb: { ChatThumb: nothing },
  chrome: { Glass: nothing, Icon: nothing },
  connection: { serverOrigin: () => "" },
  DetailsPanel: { DetailsPanel: nothing },
  detailsTab: { lastDetailsTab: nothing, rememberDetailsTab: () => {} },
  FailureStrip: { FailureContext: context() },
  FigureView: { GrewContext: context() },
  focusedChat: { setFocusedChat: () => {} },
  KeyboardKey: { KeyboardKey: nothing, KeyOverRow: nothing, useKeyboardKeyRoom: () => 0 },
  keyboard: { useKeyboardRoom: () => ({ height: value(0), screenStyle: {} }) },
  keyboardPull: { BoxEdgeContext: context() },
  links: { LinkPlace: through, ThreadLinks: through },
  lookPrefs: { useLookPrefs: () => ({}) },
  mention: { useMentions: () => {} },
  modelCache: { keepModelsOf: () => ({ stop: () => {}, warm: () => {} }) },
  NewChatChoices: { NewChatKind: nothing, RunsOnChoice: nothing },
  newChatPrograms: { programChosen: () => undefined },
  openAgain: { openAgain: () => undefined },
  PaneHead: { PaneHead: nothing },
  PlanCard: { PlanCard: nothing },
  PopMenu: { PopMenu: nothing },
  Questions: { QuestionCard: nothing },
  RightPanel: { RightPanel: nothing, useRightPanel: () => ({ openSwipe: null }) },
  Rows: {
    AgentsContext: context(),
    EditContext: context(),
    NoticeActionsContext: context(),
    ReaderToggleContext: context(),
    SelectTextContext: context(),
    ShellStopContext: context(),
    RowView: ({ row: { key } }: { readonly row: Row }) =>
      createElement(View, {
        rowKey: key,
        style: { height: (heights.get(key) ?? 0) * type.drawn.use() },
      }),
  },
  SentFiles: { opensSent: () => undefined, SentPlace: context() },
  Sheet: { Sheet: nothing, SheetHead: nothing },
  SignInSoonStrip: { SignInSoonStrip: nothing },
  scrollFrames: { useScrollFrames: () => ({ began: () => {}, rested: () => {} }) },
  sideSwipeScroll: { PanelSwipeContext: context(), TranscriptScroll: ScrollView },
  ToastLine: { ToastLine: nothing },
  theme: { colors: {} },
  threadIds: { ThreadNamesContext: context() },
  threadLinks: { useThreadLinks: () => ({ names: null }) },
  "tours/targets": { TourTarget: through, tourName: () => "", useTourAction: () => {} },
  "wakeUps/WakeUpsSheet": { WakeUpsSheet: nothing },
};
const shared: Readonly<Record<string, object>> = {
  "chat/newChatsOn": {
    OMP_ID: "",
    newChatsOn: () => ({ runs: () => undefined }),
    useNewChatsOn: () => ({ programs: [] }),
  },
  "chat/openFailure": { chatIsGone: () => false },
  "chat/rows": {
    replyOf: nothing,
    rowAt: (rows: readonly Row[], key: unknown) => rows.findIndex((row) => row.key === key),
    toolResults: () => new Map(),
  },
  "chat/transcriptRows": {
    TranscriptRows: class {
      update({ rows }: { readonly rows: readonly Row[] }): readonly Row[] {
        return rows;
      }
    },
  },
  "panels/workbench/messages": { chatFolder: () => undefined },
  "panels/workbench/questionTypes": { useToAnswer: nothing },
  "panels/workbench/threads": {
    litOf: nothing,
    loadKeptThreads: async () => {},
    newIn: () => 0,
    preloadOpenThreads: async () => {},
    sharedListOf: () => ({ subscribe: off, getSnapshot: () => 0 }),
    waitsIn: () => 0,
  },
  "perf/drawn": { useDrawn: () => {} },
  "perf/waits": { useWaitProbe: () => {}, waitsInFront: () => {} },
  "standing/persistentChats": { hasPersistentChats: () => false },
  "vendor/collab-web/lib/notices": { contentText: () => "" },
  "vendor/collab-web/lib/whole": { WholeEntryContext: context(), WholeStepContext: context() },
  "wakeUps/useWakeUps": { hasWakeUps: () => false },
};
for (const [name, is] of Object.entries(modules)) mock.module(name, () => is);
for (const [name, is] of Object.entries(ours)) mock.module(`../../src/${name}`, () => is);
for (const [name, is] of Object.entries(shared)) mock.module(`../../../ui/src/${name}`, () => is);

const DIST = "../../node_modules/@shopify/flash-list/dist";
const { PlatformConfig } = await import(`${DIST}/native/config/PlatformHelper.js`);
PlatformConfig.supportsOffsetCorrection = true;
const { RecyclerView } = await import(`${DIST}/recyclerview/RecyclerView.js`);
mock.module("@shopify/flash-list", () => ({
  FlashList: forwardRef((props: object, ref) => createElement(RecyclerView, { ...props, ref })),
}));
// (By a name TypeScript does not follow: the tests' settings have no JSX.)
const SCREEN = "../../src/ChatScreen";
const Screen: ComponentType<Readonly<Record<string, unknown>>> = (await import(SCREEN)).ChatScreen;

/** A chat for the screen to show; `set` gives it other rows. */
export function chatOf(threadId: string, first: readonly Row[]) {
  const quiet = {
    agents: [],
    going: [],
    jobs: null,
    model: null,
    olderLoad: "idle",
    phase: "live",
    lacks: new Set(),
    planMode: null,
    proposal: null,
    queue: null,
    requests: [],
    stream: null,
    toast: null,
    todos: [],
  };
  const of = (now: readonly Row[]) => ({
    ...quiet,
    rows: now,
    entries: now.map(({ entry }) => entry),
  });
  let snapshot = of(first);
  const hears = new Set<() => void>();
  chats.set(threadId, {
    threadId,
    folder: null,
    olderCount: null,
    store: {
      subscribe: (hear: () => void) => {
        hears.add(hear);
        return () => hears.delete(hear);
      },
      getSnapshot: () => snapshot,
    },
    shown: { start: off, startRead: off },
    onFolder: off,
    onGone: off,
    onMoved: off,
    onBegun: off,
    onRefused: off,
    onRunOn: off,
    open: async () => {},
    leaves: async () => {},
    keepAsLeft: () => {},
    noteDrawn: () => {},
    noteShown: () => {},
  });
  return {
    set: (now: readonly Row[]) =>
      work(() => {
        snapshot = of(now);
        for (const hear of hears) hear();
      }),
  };
}

const { window } = new JSDOM("<!doctype html><body></body>");
Object.assign(globalThis, {
  window,
  document: window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
  requestAnimationFrame: (run: () => void) => setTimeout(run, PICTURE_MS),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
});
jest.useFakeTimers();
// @ts-expect-error react-dom carries no types here.
const { createRoot } = await import("react-dom/client");

const work = async (does: () => void): Promise<void> => {
  await act(async () => does());
  drew();
};
const nobody = {
  noteEvent: () => {},
  noteTrace: () => {},
  hasCapability: () => false,
  onOutage: off,
};
const host = new Proxy(
  {},
  { get: (_host, name) => (name === "draft" ? () => "" : () => undefined) },
);

/** Opens the screen on a chat. */
export async function open(first: string) {
  phone.page = document.createElement("div");
  const root = createRoot(phone.page);
  const show = (threadId: string) =>
    work(() =>
      root.render(
        createElement(Screen, {
          key: threadId,
          client: nobody,
          host,
          paneKey: threadId,
          target: { kind: "existing", threadId, folder: null },
          listedTitle: null,
          status: null,
          width: 402,
          shown: true,
          front: true,
        }),
      ),
    );
  /** So many pictures pass. */
  const pictures = async (count: number) => {
    for (let at = 0; at < count; at++) {
      nextPicture();
      await work(() => {
        tells();
        jest.advanceTimersByTime(PICTURE_MS);
      });
    }
  };
  await show(first);
  await pictures(60);
  return {
    show,
    pictures,
    /** Another size of type, which iOS tells of before or after the rows are as high as it makes them. */
    typeIs: async (size: number, first: "told" | "drawn") => {
      await work(() => type[first].is(size));
      await pictures(2);
      await work(() => type[first === "told" ? "drawn" : "told"].is(size));
    },
    sends: () => work(() => parts.sending()),
    tapsClock: () => work(() => parts.clock()),
    presses: (label: string) => work(() => buttons.get(label)?.()),
    close: () => work(() => root.unmount()),
  };
}
