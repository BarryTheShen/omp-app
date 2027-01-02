/**
 * One question at a time, over the whole screen: everything the agents ask in every chat, one after another, for a
 * person whom twelve questions at once are too much for. A tap marks an answer, and Next gives it and brings the next
 * question; for five seconds it can be taken back, and only then does it go. A question can wait until the end, or until
 * later, or be skipped. The rules are `round.ts`, what goes to the server and when `roundRun.ts`; here is what one sees.
 *
 * It covers everything, on an iPad the columns too, and has pages of its own: a question's thread opens over it, and
 * closing the thread comes back to the same question. The dashboard asks every chat's questions, a chat only its own.
 */
import type { AppClient } from "@omp-app/client";
import type {
  FolderPath,
  ThreadId,
  WorkspaceRelativePath,
  WorkThreadSummary,
} from "@omp-app/contracts";
import { useFocusEffect } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as Haptics from "expo-haptics";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  SlideInLeft,
  SlideInRight,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { baseName } from "../../ui/src/panels/files/names";
import {
  answerOf,
  askedNow,
  EMPTY_DRAFT,
  endWords,
  heldWords,
  lineOf,
  type OmpItem,
  placeIn,
  type Round,
  startingAt,
} from "../../ui/src/panels/workbench/round";
import { RoundRun } from "../../ui/src/panels/workbench/roundRun";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useAccessQuestion } from "./AccessQuestion";
import { useWaitingOf } from "./chatAsks";
import { Icon } from "./chrome";
import { FileScreen } from "./FileScreen";
import { useThreads } from "./inView";
import { KeyboardArea } from "./KeyboardArea";
import { useKeyboardRoom, useRoomBelow } from "./keyboard";
import { LinkPlace } from "./links";
import { NamedThreads } from "./NamedThreads";
import { QuestionCard } from "./Questions";
import { ReminderSheet } from "./ReminderSheet";
import { Confetti, RoundEnd } from "./RoundEnd";
import { RoundQuestion } from "./RoundQuestion";
import { ThreadScreen } from "./ThreadScreen";
import { clockStyle, colors } from "./theme";
import type { ThreadToOpen } from "./threadLinks";
import { useToDoAsked } from "./toDoAsked";

type Pages = {
  Round: undefined;
  Thread: {
    readonly id: WorkThreadSummary["id"];
    readonly title: string;
    readonly at?: ThreadToOpen["at"];
    readonly folder: FolderPath | null;
  };
  File: { readonly folder: FolderPath; readonly path: WorkspaceRelativePath };
};
const Stack = createNativeStackNavigator<Pages>();

export function QuestionRound({
  client,
  chat,
  toDo,
  onClose,
  onToDo,
  onOpenChat,
}: {
  client: AppClient;
  /** Only this chat's questions; absent: every chat's. */
  chat?: ThreadId | undefined;
  /** Only what the person has to do themselves, from this one on (its key); absent: what they can answer. */
  toDo?: string | undefined;
  onClose: () => void;
  /** To the list of what they have to do themselves, from the end. */
  onToDo: () => void;
  /** Open its chat, in a question's thread: the round is left for it. */
  onOpenChat: (threadId: ThreadId) => void;
}) {
  const [run] = useState(
    () => new RoundRun(client, (words) => Alert.alert("Could not send", words)),
  );
  useEffect(() => () => run.close(), [run]);
  useEffect(() => {
    // iOS may end the app any time from here: what is held goes now.
    const watch = AppState.addEventListener("change", (state) => {
      if (state !== "inactive") run.hide(state === "background");
    });
    return () => watch.remove();
  }, [run]);
  return (
    <KeyboardArea name="questions" alone style={styles.screen}>
      <Stack.Navigator screenOptions={{ statusBarStyle: clockStyle() }}>
        <Stack.Screen name="Round" options={{ headerShown: false }}>
          {({ navigation }) => (
            <RoundScreen
              client={client}
              run={run}
              chat={chat}
              toDo={toDo}
              onClose={onClose}
              onToDo={onToDo}
              onOpenFile={(folder, path) => navigation.push("File", { folder, path })}
              onOpenChat={onOpenChat}
              onOpenThread={(thread) => {
                run.lookAway();
                navigation.push("Thread", thread);
              }}
            />
          )}
        </Stack.Screen>
        <Stack.Screen
          name="Thread"
          options={({ route }) => ({
            title: route.params.title,
            headerBackTitle: "Questions",
            fullScreenGestureEnabled: true,
          })}
        >
          {({ route, navigation }) => (
            <ThreadScreen
              client={client}
              id={route.params.id}
              at={route.params.at}
              chatId={null}
              folder={route.params.folder}
              onOpenFile={(folder, path) => navigation.push("File", { folder, path })}
              onOpenThread={({ id, title, at }) =>
                navigation.push("Thread", { id, title, at, folder: route.params.folder })
              }
              onOpenChat={onOpenChat}
            />
          )}
        </Stack.Screen>
        <Stack.Screen
          name="File"
          options={({ route }) => ({
            title: baseName(route.params.path),
            fullScreenGestureEnabled: true,
          })}
        >
          {({ route, navigation }) => (
            <FileScreen
              client={client}
              folder={route.params.folder}
              path={route.params.path}
              onOpenFile={(folder, path) => navigation.push("File", { folder, path })}
            />
          )}
        </Stack.Screen>
      </Stack.Navigator>
    </KeyboardArea>
  );
}

function RoundScreen({
  client,
  run,
  chat,
  toDo,
  onClose,
  onToDo,
  onOpenThread,
  onOpenFile,
  onOpenChat,
}: {
  client: AppClient;
  run: RoundRun;
  chat: ThreadId | undefined;
  toDo: string | undefined;
  onClose: () => void;
  onToDo: () => void;
  onOpenThread: (thread: Pages["Thread"]) => void;
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  onOpenChat: (threadId: ThreadId) => void;
}) {
  const insets = useSafeAreaInsets();
  const waiting = useWaitingOf(client, chat);
  const toDoAsked = useToDoAsked();
  const items = useMemo(() => {
    if (waiting === null) return null;
    return toDo === undefined ? askedNow(waiting, toDoAsked) : startingAt(waiting.toDo, toDo);
  }, [waiting, toDo, toDoAsked]);
  useEffect(() => {
    if (items !== null) run.heard(items);
  }, [items, run]);
  useFocusEffect(useCallback(() => run.lookBack(), [run]));
  const round = useSyncExternalStore(run.subscribe, run.getSnapshot);
  const chats = useThreads(client, ({ list }) => list?.chats);
  const folderOf = (chat: ThreadId | null): FolderPath | null =>
    chats?.find((each) => each.threadId === chat)?.folder ?? null;
  const [drawn, setDrawn] = useState(false);
  useWaitProbe(client, "questions: one at a time", !drawn, "questions");
  // The keyboard comes up over the foot's keys, and the box rides on it.
  const room = useRoomBelow(insets.bottom);
  const keyboardRoom = useKeyboardRoom(insets.bottom, 0, room.below);
  const item = round?.left[0];
  /** The question the times are shown for: they go with it. */
  const [reminding, setReminding] = useState<string | null>(null);
  if (reminding !== null && reminding !== item?.key) setReminding(null);

  const request = useAccessQuestion(
    client,
    item?.kind === "thread" ? item.asked : null,
    (words) => item !== undefined && run.did(item.key, words),
  );
  const draft = (item === undefined ? undefined : round?.drafts[item.key]) ?? EMPTY_DRAFT;
  const answer = answerOf(draft);
  /** A tap opened the field for words (Other…, Add a note): it takes the keyboard as it comes. */
  const opensField = useRef(false);
  const ended = round !== null && round.endedAt !== null;
  const last = (round?.left.length ?? 0) < 2;
  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.column}>
        {round !== null && ended ? null : <Top round={round} onClose={onClose} />}
        <Line round={round} run={run} />
        <Animated.View
          ref={room.ref}
          onLayout={room.onLayout}
          style={[styles.body, keyboardRoom.screenStyle]}
        >
          {round === null ? (
            <ActivityIndicator style={styles.body} color={colors.muted} />
          ) : ended ? (
            <View style={styles.body} onLayout={() => setDrawn(true)}>
              <RoundEnd
                key={round.endedAt}
                round={round}
                oneChat={chat !== undefined}
                toDo={toDo === undefined && !toDoAsked ? (waiting?.toDo.length ?? 0) : 0}
                onToDo={onToDo}
                onDone={onClose}
              />
            </View>
          ) : item === undefined ? null : (
            <Animated.View
              key={item.key}
              // The first one is there with the screen.
              entering={
                !drawn
                  ? undefined
                  : round.way === "back"
                    ? SlideInLeft.duration(SLIDE_MS)
                    : SlideInRight.duration(SLIDE_MS)
              }
              exiting={FadeOut.duration(120)}
              style={styles.body}
            >
              <LinkPlace client={client} folder={folderOf(item.chat)} onOpenFile={onOpenFile}>
                <NamedThreads
                  client={client}
                  onOpenThread={({ id, title }) =>
                    onOpenThread({ id, title, folder: folderOf(item.chat) })
                  }
                  onOpenChat={onOpenChat}
                >
                  {item.kind === "omp" ? (
                    <OmpQuestion
                      client={client}
                      item={item}
                      run={run}
                      onLayout={() => setDrawn(true)}
                    />
                  ) : (
                    <RoundQuestion
                      client={client}
                      run={run}
                      round={round}
                      item={item}
                      request={request}
                      opensField={opensField}
                      below={room.below}
                      onLayout={() => setDrawn(true)}
                      onType={(type) =>
                        run
                          .move(
                            type,
                            toDo === undefined ? type !== "do" || toDoAsked : type === "do",
                          )
                          .catch((failure: unknown) =>
                            Alert.alert(
                              "Could not change the question",
                              failure instanceof Error ? failure.message : String(failure),
                            ),
                          )
                      }
                      onOpenThread={() =>
                        onOpenThread({
                          id: item.asked.thread,
                          title: item.asked.title,
                          folder: folderOf(item.chat),
                        })
                      }
                    />
                  )}
                </NamedThreads>
              </LinkPlace>
            </Animated.View>
          )}
        </Animated.View>
        {round === null || ended || item === undefined ? null : (
          <>
            {/* Always there, so that nothing moves as an answer is marked. */}
            {item.kind === "omp" || request !== null ? null : (
              <View style={styles.keys}>
                {item.asked.question.options.length === 0 ? null : (
                  <Key
                    label="Add note"
                    off={answer === null || draft.typed !== undefined || draft.note !== undefined}
                    onPress={() => {
                      opensField.current = true;
                      run.change({ ...draft, note: "" });
                    }}
                  />
                )}
                <Key
                  label={last ? "Send" : "Next"}
                  goesOn
                  off={answer === null}
                  onPress={() => {
                    if (answer !== null) run.answer(answer);
                  }}
                />
              </View>
            )}
            <View style={[styles.keys, styles.foot]}>
              {last ? null : <Key label="Ask at the end" onPress={() => run.toTheEnd()} />}
              {item.kind === "omp" ? null : (
                <>
                  <Key label="Remind me" onPress={() => setReminding(item.key)} />
                  <Key label="Skip" onPress={() => run.skip()} />
                </>
              )}
            </View>
          </>
        )}
        <View style={{ height: insets.bottom }} />
      </View>
      {reminding === null ? null : (
        <ReminderSheet
          bottom={insets.bottom}
          onClose={() => setReminding(null)}
          onPick={(until) => {
            setReminding(null);
            run.putAway(until);
          }}
        />
      )}
      {round !== null && ended && endWords(round).paper ? <Confetti key={round.endedAt} /> : null}
    </View>
  );
}

/** × to leave, how far the round is, and which question of how many this one is. */
function Top({ round, onClose }: { round: Round | null; onClose: () => void }) {
  const place = round === null ? null : placeIn(round);
  const part = place === null || place.of === 0 ? 0 : place.done / place.of;
  const filled = useSharedValue(part);
  useEffect(() => {
    filled.value = withTiming(part, { duration: SLIDE_MS });
  }, [part, filled]);
  const fill = useAnimatedStyle(() => ({ width: `${filled.value * 100}%` }));
  return (
    <View style={styles.top}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close"
        onPress={onClose}
        style={({ pressed }) => [styles.close, pressed && styles.pressed]}
      >
        <Icon name="xmark" size={18} color={colors.text} />
      </Pressable>
      <View style={styles.track}>
        <Animated.View style={[styles.fill, fill]} />
      </View>
      {place === null ? null : (
        <Text style={styles.count} maxFontSizeMultiplier={1.6}>
          {place.at} of {place.of}
        </Text>
      )}
    </View>
  );
}

/** The one line under the bar: what was just answered, and the way back. Its room is always there, so nothing moves. */
function Line({ round, run }: { round: Round | null; run: RoundRun }) {
  const held = round?.held ?? null;
  const words = round === null ? null : lineOf(round);
  return (
    <View style={styles.lineRoom}>
      {held !== null ? (
        <Animated.View
          key={held.item.key}
          entering={FadeIn.duration(200)}
          exiting={FadeOut.duration(200)}
          style={styles.line}
        >
          <Text style={styles.lineText} numberOfLines={1} maxFontSizeMultiplier={1.4}>
            {heldWords(held, Date.now())}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Undo"
            onPress={() => {
              void Haptics.selectionAsync();
              run.takeBack();
            }}
            style={({ pressed }) => [styles.lineKey, pressed && styles.pressed]}
          >
            <Text style={styles.lineKeyText} maxFontSizeMultiplier={1.4}>
              Undo
            </Text>
          </Pressable>
        </Animated.View>
      ) : words !== null ? (
        <Animated.View
          key={words}
          entering={FadeIn.duration(200)}
          exiting={FadeOut.duration(200)}
          style={styles.line}
        >
          <Text
            style={styles.lineText}
            accessibilityLiveRegion="polite"
            maxFontSizeMultiplier={1.4}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
          >
            {words}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

/** omp's own question that stops its chat, on the card it has everywhere. */
function OmpQuestion({
  client,
  item,
  run,
  onLayout,
}: {
  client: AppClient;
  item: OmpItem;
  run: RoundRun;
  onLayout: () => void;
}): ReactNode {
  return (
    <View style={styles.body} onLayout={onLayout}>
      <Text style={styles.from} numberOfLines={1}>
        {item.title ?? "A new chat"} is waiting for this
      </Text>
      <QuestionCard
        client={client}
        chat={item.chat}
        request={item.request}
        onAnswer={(id, answer) => run.answerOmp(item, id, answer)}
      />
    </View>
  );
}

/** The second tap of a double one was meant for the question before: it does nothing to the next. */
const DOUBLE_TAP_MS = 400;

function Key({
  label,
  goesOn = false,
  off = false,
  onPress,
}: {
  label: string;
  /** It gives the answer: the one to press. */
  goesOn?: boolean;
  /** There is nothing for it to do yet. */
  off?: boolean;
  onPress: () => void;
}) {
  const pressedAt = useRef(0);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off }}
      disabled={off}
      onPress={() => {
        const now = Date.now();
        if (now - pressedAt.current < DOUBLE_TAP_MS) return;
        pressedAt.current = now;
        void Haptics.selectionAsync();
        onPress();
      }}
      style={({ pressed }) => [
        styles.key,
        goesOn && styles.next,
        (pressed || off) && styles.pressed,
      ]}
    >
      <Text
        style={[styles.keyText, goesOn && styles.nextText]}
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.6}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** A question comes in, and the bar fills, in this time. */
const SLIDE_MS = 260;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  /** On an iPad the questions stand in the middle. */
  column: { flex: 1, width: "100%", maxWidth: 640, alignSelf: "center" },
  body: { flex: 1 },
  top: { flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 8, paddingRight: 20 },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  track: {
    flex: 1,
    height: 5,
    borderRadius: 3,
    overflow: "hidden",
    backgroundColor: colors.surface,
  },
  fill: { height: 5, borderRadius: 3, backgroundColor: colors.accent },
  count: { color: colors.muted, fontSize: 14, fontVariant: ["tabular-nums"] },
  lineRoom: { height: 48, paddingHorizontal: 20, justifyContent: "center" },
  line: { flexDirection: "row", alignItems: "center", gap: 16 },
  lineText: { flex: 1, color: colors.muted, fontSize: 15 },
  lineKey: { minHeight: 44, justifyContent: "center" },
  lineKeyText: { color: colors.accent, fontSize: 15, fontWeight: "600" },
  from: { color: colors.muted, fontSize: 14, paddingHorizontal: 20, paddingVertical: 13 },
  keys: { flexDirection: "row", gap: 8, paddingHorizontal: 20, paddingTop: 8 },
  foot: { paddingBottom: 6 },
  key: {
    flex: 1,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
    borderRadius: 14,
    backgroundColor: colors.surface,
  },
  /** As wide as two of the keys under it and the gap between them. */
  next: { flexGrow: 2, flexBasis: 8, minHeight: 56, backgroundColor: colors.accent },
  keyText: { color: colors.text, fontSize: 15, fontWeight: "500" },
  nextText: { color: colors.onAccent, fontSize: 18, fontWeight: "700" },
  pressed: { opacity: 0.5 },
});
