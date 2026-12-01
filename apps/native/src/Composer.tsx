/**
 * The message box: Send to an idle chat; while omp works, Queue (the message waits for the reply's end) or, with
 * nothing typed, Stop (the queued messages come back into the box). A message that fails to send comes back too.
 */
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { ChatQueue } from "../../ui/src/chat/store";
import type { NativeChat } from "./chat";
import { colors } from "./theme";

export function Composer({
  chat,
  working,
  queue,
}: {
  chat: NativeChat;
  working: boolean;
  queue: ChatQueue;
}) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const typed = text.trim() !== "";
  const queued = queue.steering.length + queue.followUp.length;

  async function send(mode: "steer" | "followUp") {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const value = text;
    setText("");
    setProblem(null);
    try {
      await chat.send(value, mode);
    } catch (error) {
      setText((current) => (current === "" ? value : `${value}\n\n${current}`));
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

  return (
    <View style={styles.wrap}>
      {queued > 0 ? (
        <Text style={styles.note}>
          {queued} {queued === 1 ? "message waits" : "messages wait"} for the reply's end
        </Text>
      ) : null}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <View style={styles.box}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder="Message"
          placeholderTextColor={colors.muted}
          multiline
          accessibilityLabel="Message"
          testID="message-box"
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.label}
          disabled={!action.enabled}
          onPress={action.run}
          hitSlop={8}
          style={({ pressed }) => [
            styles.button,
            action.label === "Stop" ? styles.stop : styles.go,
            (!action.enabled || pressed) && styles.dim,
          ]}
        >
          <Text style={action.label === "Stop" ? styles.stopLabel : styles.goLabel}>
            {action.label}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 8,
    gap: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  note: { color: colors.muted, fontSize: 13, paddingHorizontal: 4 },
  problem: { color: colors.danger, fontSize: 13, paddingHorizontal: 4 },
  box: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: {
    flex: 1,
    maxHeight: 140,
    minHeight: 40,
    color: colors.text,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 16,
  },
  button: {
    minHeight: 40,
    minWidth: 64,
    borderRadius: 20,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  go: { backgroundColor: colors.accent },
  stop: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 },
  dim: { opacity: 0.5 },
  goLabel: { color: colors.onAccent, fontSize: 16, fontWeight: "600" },
  stopLabel: { color: colors.text, fontSize: 16, fontWeight: "600" },
});
