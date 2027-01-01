/** Until when a question is put away (`QuestionRound.tsx`): a few times, each one tap, and the next 14 days in a row. */
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut, SlideInDown, SlideOutDown } from "react-native-reanimated";
import { clockAt } from "../../ui/src/clock";
import { reminderDays, reminders } from "../../ui/src/panels/workbench/round";
import { colors } from "./theme";

export function ReminderSheet({
  bottom,
  onPick,
  onClose,
}: {
  /** The home indicator's room. */
  bottom: number;
  onPick: (until: number) => void;
  onClose: () => void;
}) {
  const [now] = useState(Date.now);
  const pick = (until: number) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onPick(until);
  };
  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <Animated.View
        entering={FadeIn.duration(180)}
        exiting={FadeOut.duration(160)}
        style={[StyleSheet.absoluteFill, styles.dim]}
      >
        <Pressable
          style={styles.fill}
          accessibilityRole="button"
          accessibilityLabel="Not now"
          onPress={onClose}
        />
      </Animated.View>
      <View style={styles.foot} pointerEvents="box-none">
        <Animated.View
          entering={SlideInDown.duration(260)}
          exiting={SlideOutDown.duration(200)}
          style={[styles.sheet, { paddingBottom: bottom + 16 }]}
        >
          <Text style={styles.title} accessibilityRole="header">
            Ask me again
          </Text>
          {/* At the largest text size the rows are taller than a small phone. */}
          <ScrollView style={styles.rows} bounces={false} keyboardShouldPersistTaps="handled">
            {reminders(now).map(({ label, when, until }) => (
              <Pressable
                key={label}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityHint={when}
                onPress={() => pick(until)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <Text style={styles.label}>{label}</Text>
                <Text style={styles.when}>{when}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={styles.daysArea}
            contentContainerStyle={styles.days}
          >
            {reminderDays(now).map(({ label, when, until }) => (
              <Pressable
                key={until}
                accessibilityRole="button"
                accessibilityLabel={`${label} ${when} at ${clockAt(9)}`}
                onPress={() => pick(until)}
                style={({ pressed }) => [styles.day, pressed && styles.pressed]}
              >
                <Text style={styles.when}>{label}</Text>
                <Text style={styles.date}>{when}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dim: { backgroundColor: "rgba(0,0,0,0.5)" },
  fill: { flex: 1 },
  foot: { flex: 1, justifyContent: "flex-end", alignItems: "center" },
  sheet: {
    width: "100%",
    maxWidth: 640,
    maxHeight: "85%",
    paddingTop: 20,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: colors.surface,
  },
  title: {
    color: colors.muted,
    fontSize: 15,
    fontWeight: "600",
    paddingHorizontal: 20,
    paddingBottom: 6,
  },
  rows: { flexGrow: 0 },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: 12,
    minHeight: 56,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  label: { color: colors.text, fontSize: 18, fontWeight: "500" },
  when: { color: colors.muted, fontSize: 15, fontVariant: ["tabular-nums"] },
  daysArea: { flexGrow: 0, flexShrink: 0, marginTop: 10 },
  days: { gap: 8, paddingHorizontal: 20 },
  day: {
    minWidth: 64,
    minHeight: 60,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: colors.background,
  },
  date: { color: colors.text, fontSize: 16, fontWeight: "600" },
  pressed: { opacity: 0.5 },
});
