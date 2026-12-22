/** What the App page's parts share: a setting's line (its name, what it does, its control) and a field. */
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, TextInput, type TextInputProps, View } from "react-native";
import { colors } from "../../theme";

export const failureWords = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** "Nov 20": a day, in this phone's time. */
export const dayOf = (at: string): string =>
  new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** "3:45 PM": a time of day, in this phone's time. */
export const timeOf = (at: string): string =>
  new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** A setting's line: its name and what it does on the left, its control on the right. */
export function Line({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.line}>
      <View style={styles.words}>
        <Text style={styles.title}>{title}</Text>
        {detail === undefined ? null : <Text style={styles.detail}>{detail}</Text>}
      </View>
      {children}
    </View>
  );
}

/** One of a few choices, side by side; the chosen one stands out. */
export function Segments<T>({
  label,
  choices,
  chosen,
  disabled = false,
  onPick,
}: {
  /** What is chosen, for a screen reader. */
  label: string;
  choices: readonly { readonly value: T; readonly label: string }[];
  chosen: T;
  disabled?: boolean;
  onPick: (value: T) => void;
}) {
  return (
    <View style={styles.segments} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {choices.map((each) => {
        const on = each.value === chosen;
        return (
          <Pressable
            key={each.label}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled }}
            disabled={disabled}
            onPress={() => onPick(each.value)}
            style={[styles.segment, on && styles.segmentOn]}
          >
            <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{each.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * A labelled text field. A hidden one holds a key, not a password of this phone's: two in a row (Bark's device and
 * encryption keys) read to iOS as a new account's password and its repeat, and it laid its yellow "Automatic Strong
 * Password" cover over both (simulator check, 2026-12-11); marked as a one-time code, iOS offers no password.
 */
export function Field({ label, style, ...input }: { label: string } & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.detail}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={colors.muted}
        style={[styles.input, style]}
        {...(input.secureTextEntry === true ? { textContentType: "oneTimeCode" as const } : {})}
        {...input}
      />
    </View>
  );
}

/** Text to copy (a command), selectable as a whole. */
export function Command({ text }: { text: string }) {
  return (
    <Text selectable style={styles.command}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6 },
  words: { flex: 1, gap: 2 },
  title: { color: colors.text, fontSize: 15 },
  detail: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  segments: {
    flexDirection: "row",
    borderRadius: 10,
    backgroundColor: colors.surface,
    padding: 3,
    gap: 3,
  },
  segment: {
    flex: 1,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  segmentOn: { backgroundColor: colors.background },
  segmentText: { color: colors.muted, fontSize: 14 },
  segmentTextOn: { color: colors.text, fontWeight: "600" },
  field: { gap: 4 },
  input: {
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  command: {
    color: colors.text,
    fontFamily: "Menlo",
    fontSize: 12,
    padding: 8,
    borderRadius: 8,
    backgroundColor: colors.background,
  },
});
