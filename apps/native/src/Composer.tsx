/**
 * The message box, a floating card as in the ChatGPT and Claude apps: the text on top, one round button under it on
 * the right. ↑ sends to an idle chat; while omp works ↑ queues (the message waits for the reply's end) and, with nothing
 * typed, ■ stops (the queued messages come back into the box). A message that fails to send, or that Stop took back
 * before omp started it, comes back too. What is typed is kept per chat (`draft`), across switching chats.
 */

import type { PlanModeStatus } from "@omp-app/contracts/chat-host";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ChatModel, ChatQueue } from "../../ui/src/chat/store";
import { ChatSheet } from "./ChatSheet";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { useKeyboardUp } from "./keyboard";
import { colors } from "./theme";

/** `next` before `current` in the box, a blank line between. */
const joined = (next: string, current: string): string =>
  current === "" ? next : `${next}\n\n${current}`;

export function Composer({
  chat,
  working,
  queue,
  draft,
  onDraft,
  model,
  thinking,
  planMode,
}: {
  chat: NativeChat;
  working: boolean;
  queue: ChatQueue;
  /** What was typed in this chat before (the box starts with it). */
  draft: string;
  onDraft: (text: string) => void;
  /** The chat's model, thinking level and plan mode: the empty box names the first two, ＋ changes all three. */
  model: ChatModel | null;
  thinking: string | null;
  planMode: PlanModeStatus | null;
}) {
  const [sheet, setSheet] = useState(false);
  const [text, setText] = useState(draft);
  const [problem, setProblem] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  const typed = text.trim() !== "";
  const queued = queue.steering.length + queue.followUp.length;

  const keep = useRef(onDraft);
  keep.current = onDraft;
  useEffect(() => keep.current(text), [text]);
  // A message Stop took back before omp started its turn (or one omp refused) comes back into the box.
  useEffect(
    () => chat.store.onSendDropped((sent) => setText((current) => joined(sent.text, current))),
    [chat],
  );

  async function send(mode: "steer" | "followUp") {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const value = text;
    setText("");
    setProblem(null);
    try {
      await chat.send(value, mode);
    } catch (error) {
      setText((current) => joined(value, current));
      setProblem(error instanceof Error ? error.message : String(error));
    }
  }

  async function stop() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setProblem(null);
    try {
      const back = await chat.stop();
      if (back.length > 0)
        setText((current) => [...back, current].filter((part) => part !== "").join("\n\n"));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  }

  const action = !working
    ? { label: "Send", run: () => void send("steer"), enabled: typed }
    : typed
      ? { label: "Queue", run: () => void send("followUp"), enabled: true }
      : { label: "Stop", run: () => void stop(), enabled: true };
  const stopping = action.label === "Stop";

  return (
    <View
      style={[styles.wrap, { paddingBottom: keyboardUp ? 8 : Math.max(insets.bottom, 8) }]}
      pointerEvents="box-none"
    >
      {queued > 0 ? (
        <Text style={styles.note}>
          {queued} {queued === 1 ? "message waits" : "messages wait"} for the reply's end
        </Text>
      ) : null}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <View style={styles.card}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={(next) => {
            setText(next);
            setProblem(null);
          }}
          placeholder={
            model === null ? "Ask omp" : `${model.name}${thinking === null ? "" : ` · ${thinking}`}`
          }
          placeholderTextColor={colors.muted}
          multiline
          accessibilityLabel="Message"
          testID="message-box"
        />
        <View style={styles.bar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="This chat's settings"
            onPress={() => setSheet(true)}
            hitSlop={8}
            style={({ pressed }) => [styles.button, styles.plus, pressed && styles.pressed]}
          >
            <Icon name="plus" size={16} color={colors.text} />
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
          <View style={styles.grow} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.label}
            disabled={!action.enabled}
            onPress={action.run}
            hitSlop={8}
            style={({ pressed }) => [
              styles.button,
              stopping ? styles.stop : action.enabled ? styles.go : styles.idle,
              pressed && styles.pressed,
            ]}
          >
            <Icon
              name={stopping ? "stop.fill" : "arrow.up"}
              size={stopping ? 13 : 16}
              color={stopping ? colors.background : action.enabled ? colors.onAccent : colors.muted}
            />
          </Pressable>
        </View>
      </View>
      <ChatSheet
        chat={chat}
        visible={sheet}
        onClose={() => setSheet(false)}
        model={model}
        thinking={thinking}
        planMode={planMode}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 10, paddingTop: 6, gap: 4 },
  note: {
    alignSelf: "center",
    color: colors.muted,
    fontSize: 13,
    backgroundColor: colors.surface,
    borderRadius: 10,
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  problem: { color: colors.danger, fontSize: 13, paddingHorizontal: 8 },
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
  input: { maxHeight: 160, minHeight: 24, color: colors.text, fontSize: 17, paddingTop: 0 },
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
});
