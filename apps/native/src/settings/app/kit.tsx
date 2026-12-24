/** What the App page's parts share: a setting's line (its name, what it does, its control) and a field. */
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, TextInput, type TextInputProps, View } from "react-native";
import { showSheet } from "../../actionSheet";
import { Icon } from "../../chrome";
import { colors } from "../../theme";

export const failureWords = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** "Nov 20": a day, in this phone's time. */
export const dayOf = (at: string): string =>
  new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** "3:45 PM": a time of day, in this phone's time. */
export const timeOf = (at: string): string =>
  new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/**
 * A setting's line: its name and its control, and under them what it does, over the whole width. Beside the control the
 * words stood in a column of two or three words a line.
 */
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
      <View style={styles.head}>
        <Text style={styles.title}>{title}</Text>
        {children}
      </View>
      {detail === undefined ? null : <Text style={styles.detail}>{detail}</Text>}
    </View>
  );
}

/** One of many choices: the one in force, which opens iOS's sheet of all of them with a check beside it. */
export function Picker<T>({
  label,
  choices,
  chosen,
  face,
  disabled = false,
  onPick,
}: {
  /** What is chosen: the sheet's title, and for a screen reader. */
  label: string;
  choices: readonly { readonly value: T; readonly label: string }[];
  chosen: T | undefined;
  /** What the button says where the choice's own label is not it: a shorter one, or a value that is not among them. */
  face?: string;
  disabled?: boolean;
  onPick: (value: T) => void;
}) {
  const at = choices.findIndex((each) => each.value === chosen);
  const words = face ?? choices[at]?.label ?? "Not set";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${words}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={() =>
        showSheet(
          {
            title: label,
            options: [
              ...choices.map((each, index) => `${index === at ? "✓ " : ""}${each.label}`),
              "Cancel",
            ],
            cancelButtonIndex: choices.length,
          },
          (index) => {
            const picked = choices[index];
            if (picked !== undefined && index !== at) onPick(picked.value);
          },
        )
      }
      style={({ pressed }) => [styles.picker, (pressed || disabled) && styles.dim]}
    >
      <Text style={styles.pickerText} numberOfLines={1}>
        {words}
      </Text>
      <Icon name="chevron.up.chevron.down" size={10} color={colors.muted} />
    </Pressable>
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
  line: { gap: 4, paddingVertical: 6 },
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { flex: 1, color: colors.text, fontSize: 15 },
  detail: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  picker: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "65%",
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pickerText: { flexShrink: 1, color: colors.text, fontSize: 14 },
  dim: { opacity: 0.55 },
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
