/**
 * The message box, a floating card as in the ChatGPT and Claude apps: the text on top, one round button under it on
 * the right. ↑ sends to an idle chat; while omp works ↑ queues (the message waits for the reply's end) and, with nothing
 * typed, ■ stops (the queued messages come back into the box). A message that fails to send comes back too.
 */
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ChatQueue } from "../../ui/src/chat/store";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { colors } from "./theme";

/** Whether the keyboard is up (then it covers the home indicator, and the box needs no room for it). */
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardWillShow", () => setUp(true));
    const hidden = Keyboard.addListener("keyboardWillHide", () => setUp(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return up;
}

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
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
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
          onChangeText={setText}
          placeholder="Ask omp"
          placeholderTextColor={colors.muted}
          multiline
          accessibilityLabel="Message"
          testID="message-box"
        />
        <View style={styles.bar}>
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
  bar: { flexDirection: "row", justifyContent: "flex-end", paddingTop: 6 },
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
