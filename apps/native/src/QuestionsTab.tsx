/**
 * The chat's side questions (omp's `/btw`), as the web app's panel shows them: the topics, newest first, each
 * with its time, its follow-ups and whether it is still answering; a topic in full (each question and its answer, the
 * answer streaming in), with Stop answer and Copy answer; and a field at the foot to ask, or to go on. Their answers stay out of the
 * chat.
 */
import { asSentence } from "@omp-app/contracts";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Pressable,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type BtwRecord, type BtwTurn, copyText, latestTurn, turnsOf } from "../../ui/src/btw/btw";
import { begun, moment } from "../../ui/src/clock";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useTyped } from "../../ui/src/standing/typed";
import { COPIED_FOR_MS, usePassing } from "../../ui/src/usePassing";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { useInSight } from "./inView";
import { useKeyboardRoom, useRoomBelow } from "./keyboard";
import { Md } from "./Rows";
import { useOpenQuestion } from "./sideQuestions";
import { PanelScroll } from "./sideSwipeScroll";
import { colors } from "./theme";
import { useThreadsNamed } from "./threadIds";

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);
/** The latest turn's state, in the omp app's words; nothing once it is complete. */
function statusWord(status: BtwTurn["status"]): string | null {
  switch (status) {
    case "running":
      return "Answering";
    case "cancelled":
      return "Canceled";
    case "error":
      return "Failed";
    case "interrupted":
      return "Interrupted";
    default:
      return null;
  }
}

export function QuestionsTab({ chat }: { chat: NativeChat }) {
  const { records, open, setOpen } = useOpenQuestion(chat.btw, useInSight());
  const named = useThreadsNamed();
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    chat.loadBtw().catch((failure: unknown) => setProblem(say(failure)));
  }, [chat]);
  useWaitProbe(
    chat.client,
    "side questions: list",
    records === null && problem === null,
    "questions",
  );
  const record = records?.find((each) => each.id === open);
  // The view rides the keyboard frame by frame, as Workbench's does.
  const insets = useSafeAreaInsets();
  const room = useRoomBelow(insets.bottom);
  const keyboardRoom = useKeyboardRoom(insets.bottom, 0, room.below);
  const list = useRef<ScrollViewInstance>(null);
  return (
    <Animated.View
      ref={room.ref}
      onLayout={room.onLayout}
      style={[styles.fill, keyboardRoom.screenStyle]}
    >
      <PanelScroll
        ref={list}
        automaticallyAdjustsScrollIndicatorInsets={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={styles.fill}
      >
        {record !== undefined ? (
          <Topic key={record.id} chat={chat} record={record} onBack={() => setOpen(null)} />
        ) : records === null ? (
          <Text style={[styles.muted, styles.pad]}>{problem ?? "Loading the side questions…"}</Text>
        ) : records.length === 0 ? (
          <View style={[styles.pad, styles.gap]}>
            <Text style={styles.text}>No side questions yet</Text>
            <Text style={styles.muted}>
              Ask about this chat here. The answer stays out of the main conversation.
            </Text>
          </View>
        ) : (
          <View style={styles.pad} accessibilityLabel="Side questions">
            {records.map((topic) => {
              const latest = latestTurn(topic);
              const word = statusWord(latest.status);
              const followUps = topic.followUps?.length ?? 0;
              return (
                <Pressable
                  key={topic.id}
                  accessibilityRole="button"
                  onPress={() => {
                    chat.btw.select(topic.id);
                    setOpen(topic.id);
                  }}
                  style={({ pressed }) => [styles.topic, pressed && styles.pressed]}
                >
                  <Text style={styles.text} numberOfLines={2}>
                    {named(topic.question)}
                  </Text>
                  <View style={styles.row}>
                    {latest.status === "running" ? <View style={styles.dot} /> : null}
                    <Text style={styles.muted}>
                      {begun(moment(topic.createdAt))}
                      {followUps === 0
                        ? ""
                        : ` · ${followUps} ${followUps === 1 ? "follow-up" : "follow-ups"}`}
                      {word === null ? "" : ` · ${word}`}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </PanelScroll>
      {records === null ? null : (
        <Ask
          chat={chat}
          topic={record?.id}
          onAsked={() => list.current?.scrollToEnd({ animated: true })}
        />
      )}
    </Animated.View>
  );
}

/** The field at the panel's foot: a question of its own, or on in the topic that is open. What waits stands over it. */
function Ask({
  chat,
  topic,
  onAsked,
}: {
  chat: NativeChat;
  topic: string | undefined;
  onAsked: () => void;
}) {
  const { waiting } = useSyncExternalStore(chat.btw.subscribe, chat.btw.getSnapshot);
  const [typed, setTyped] = useTyped<string>(`side-question:${chat.threadId ?? "new"}`);
  const ready = (typed ?? "").trim() !== "";
  const ask = () => {
    const question = (typed ?? "").trim();
    if (question === "") return;
    void Haptics.selectionAsync();
    setTyped(null);
    chat.btw.askLater(chat.sendBtw, question, topic);
    if (topic !== undefined) onAsked();
  };
  return (
    <View style={styles.foot}>
      {waiting.map(({ key, question, state, problem }) => (
        <View key={key} style={styles.waiting}>
          <View style={styles.fill}>
            <Text style={styles.text} numberOfLines={2}>
              {question}
            </Text>
            {state === "failed" ? (
              <Text style={styles.problem}>
                Could not ask the question. {asSentence(problem ?? "")}
              </Text>
            ) : (
              <Text style={styles.muted}>
                {state === "sent" ? "Asking…" : "Asked when the answer before it ends."}
              </Text>
            )}
          </View>
          {state === "failed" ? (
            <Button label="Ask again" onPress={() => chat.btw.askAgain(key)} />
          ) : null}
          {state === "sent" ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Remove the question"
              onPress={() => chat.btw.forget(key)}
              style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
            >
              <Icon name="xmark" size={14} color={colors.muted} />
            </Pressable>
          )}
        </View>
      ))}
      <View style={styles.asks}>
        <TextInput
          style={styles.input}
          value={typed ?? ""}
          onChangeText={setTyped}
          placeholder={topic === undefined ? "Ask a side question" : "Ask about this answer"}
          placeholderTextColor={colors.muted}
          multiline
          accessibilityLabel={topic === undefined ? "Side question" : "Follow-up question"}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ask the question"
          accessibilityState={{ disabled: !ready }}
          disabled={!ready}
          onPress={ask}
          hitSlop={4}
          style={({ pressed }) => [styles.send, ready && styles.strong, pressed && styles.pressed]}
        >
          <Icon name="arrow.up" size={16} color={ready ? colors.onAccent : colors.muted} />
        </Pressable>
      </View>
    </View>
  );
}

/** One topic: its turns, Stop answer while it answers, and Copy answer; the field under it goes on in it. */
function Topic({
  chat,
  record,
  onBack,
}: {
  chat: NativeChat;
  record: BtwRecord;
  onBack: () => void;
}) {
  const latest = latestTurn(record);
  const running = latest.status === "running";
  const [copied, setCopied] = usePassing(COPIED_FOR_MS);
  const [problem, setProblem] = useState<string | null>(null);
  const answer = copyText(record);
  const named = useThreadsNamed();
  return (
    <View style={[styles.pad, styles.gap]} accessibilityLabel="Side question">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="All questions"
        onPress={onBack}
        hitSlop={10}
      >
        <View style={styles.back}>
          <Icon name="chevron.left" size={14} color={colors.accent} />
          <Text style={styles.backText}>All questions</Text>
        </View>
      </Pressable>
      {turnsOf(record).map((turn, index) => {
        const word = statusWord(turn.status);
        return (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: a topic's turns keep their order
            key={index}
            style={styles.turn}
          >
            <Text style={styles.muted}>
              {index === 0
                ? begun(moment(turn.createdAt))
                : `Follow-up · ${moment(turn.createdAt)}`}
              {word === null ? "" : ` · ${word}`}
            </Text>
            <View style={styles.question} accessibilityLabel="Your question">
              <Text style={styles.text}>{named(turn.question)}</Text>
            </View>
            <View accessibilityLabel="Answer">
              {turn.answer === "" ? (
                <Text style={styles.muted}>
                  {turn.status === "running" ? "Thinking…" : "No answer text."}
                </Text>
              ) : (
                <Md text={turn.answer} streaming={turn.status === "running"} />
              )}
              {turn.error === undefined ? null : <Text style={styles.problem}>{turn.error}</Text>}
              {turn.status === "interrupted" ? (
                <Text style={styles.muted}>Not resumed in this view.</Text>
              ) : null}
            </View>
          </View>
        );
      })}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <View style={styles.buttons}>
        {running ? (
          <Button
            label="Stop answer"
            onPress={() =>
              chat.cancelBtw(record.id).catch((failure: unknown) => setProblem(say(failure)))
            }
          />
        ) : null}
        {answer === undefined ? null : (
          <Button
            label={copied ?? "Copy answer"}
            onPress={() =>
              void Clipboard.setStringAsync(answer).then(() => {
                setCopied("✓ Copied");
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              })
            }
          />
        )}
      </View>
    </View>
  );
}

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pad: { paddingHorizontal: 16, paddingVertical: 12 },
  gap: { gap: 10 },
  text: { color: colors.text, fontSize: 15 },
  muted: { color: colors.muted, fontSize: 13 },
  problem: { color: colors.danger, fontSize: 13 },
  topic: {
    gap: 4,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.accent },
  pressed: { opacity: 0.7 },
  back: { flexDirection: "row", alignItems: "center", gap: 4 },
  backText: { color: colors.accent, fontSize: 16 },
  turn: { gap: 6 },
  question: {
    alignSelf: "flex-end",
    maxWidth: "88%",
    padding: 10,
    borderRadius: 14,
    backgroundColor: colors.surface,
  },
  fill: { flex: 1 },
  foot: {
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  waiting: { flexDirection: "row", alignItems: "center", gap: 8 },
  remove: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  asks: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 140,
    color: colors.text,
    fontSize: 16,
    paddingHorizontal: 12,
    paddingTop: 11,
    paddingBottom: 11,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  send: {
    width: 40,
    height: 40,
    marginBottom: 2,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: {
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  strong: { backgroundColor: colors.accent },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: "500" },
});
