/**
 * The quick panel, in the keyboard's place (the omp app's phone ⚡, as Termius's side panel): this phone's prompts, sent
 * with one tap or put in the box with a touch and hold to be changed first, and the messages sent before in this chat,
 * put in the box with a tap. It fills the room the message box gives it (as tall as the keyboard it stands in for).
 */
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useQuickPrompts } from "./quickPrompts";
import { colors } from "./theme";

export function QuickPanel({
  history,
  disabled,
  onSend,
  onPut,
}: {
  /** What was sent in this chat, oldest first. */
  history: readonly string[];
  /** The chat is not ready for a prompt yet. */
  disabled: boolean;
  /** Sends the text at once (a steer while omp works). */
  onSend: (text: string) => void;
  /** Puts the text in the box, with the keyboard up. */
  onPut: (text: string) => void;
}) {
  const [tab, setTab] = useState<"prompts" | "sent">("prompts");
  const prompts = useQuickPrompts();
  return (
    <View style={styles.panel} accessibilityLabel="Quick prompts">
      <View style={styles.tabs} accessibilityRole="tablist">
        {(["prompts", "sent"] as const).map((name) => (
          <Pressable
            key={name}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === name }}
            onPress={() => setTab(name)}
            style={[styles.tab, tab === name && styles.tabOn]}
          >
            <Text style={[styles.tabText, tab === name && styles.tabTextOn]}>
              {name === "prompts" ? "Prompts" : "Sent"}
            </Text>
          </Pressable>
        ))}
      </View>
      <ScrollView
        automaticallyAdjustsScrollIndicatorInsets={false}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="always"
      >
        {tab === "prompts" ? (
          <View style={styles.grid}>
            {prompts.map((prompt) => (
              <Pressable
                key={prompt}
                accessibilityRole="button"
                accessibilityLabel={prompt}
                accessibilityHint="Sends it. Touch and hold to change it first."
                disabled={disabled}
                onPress={() => onSend(prompt)}
                onLongPress={() => onPut(prompt)}
                style={({ pressed }) => [
                  styles.prompt,
                  pressed && styles.pressed,
                  disabled && styles.off,
                ]}
              >
                <Text style={styles.promptText} numberOfLines={2}>
                  {prompt}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : history.length === 0 ? (
          <Text style={styles.empty}>Nothing sent in this chat yet.</Text>
        ) : (
          [...history]
            .map((text, index) => ({ text, index }))
            .reverse()
            .map(({ text, index }) => (
              <Pressable
                key={index}
                accessibilityRole="button"
                onPress={() => onPut(text)}
                style={({ pressed }) => [styles.sent, pressed && styles.pressed]}
              >
                <Text style={styles.sentText} numberOfLines={1}>
                  {text}
                </Text>
              </Pressable>
            ))
        )}
      </ScrollView>
      <Text style={styles.foot}>
        {tab === "prompts" ? "Tap to send · hold to change it first" : "Tap to put it in the box"}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    flex: 1,
    marginTop: 6,
    borderRadius: 16,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  tabs: {
    flexDirection: "row",
    gap: 4,
    padding: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  tab: { flex: 1, alignItems: "center", paddingVertical: 6, borderRadius: 10 },
  tabOn: { backgroundColor: colors.border },
  tabText: { color: colors.muted, fontSize: 14, fontWeight: "500" },
  tabTextOn: { color: colors.text },
  body: { padding: 8, gap: 4 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  prompt: {
    width: "48.5%",
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: colors.background,
  },
  pressed: { opacity: 0.7 },
  off: { opacity: 0.4 },
  promptText: { color: colors.text, fontSize: 15 },
  empty: { color: colors.muted, fontSize: 14, padding: 8 },
  sent: { minHeight: 44, justifyContent: "center", paddingHorizontal: 10, borderRadius: 10 },
  sentText: { color: colors.text, fontSize: 15 },
  foot: { color: colors.muted, fontSize: 12, paddingHorizontal: 12, paddingBottom: 8 },
});
