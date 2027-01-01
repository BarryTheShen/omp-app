/** What the App page's parts share: a setting's line (its name, what it does, its control) and a field. */
import { type ComponentRef, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  useWindowDimensions,
  View,
} from "react-native";
import { type Choice, useChoices } from "../../choices";
import { Icon } from "../../chrome";
import { colors } from "../../theme";

export const failureWords = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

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

/** One of many choices: the one in force, which opens all of them with a check beside it (`choices.tsx`). */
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
  choices: readonly Choice<T>[];
  chosen: T | undefined;
  /** What the button says where the choice's own label is not it: a shorter one, or a value that is not among them. */
  face?: string;
  disabled?: boolean;
  onPick: (value: T) => void;
}) {
  const { open, sheet } = useChoices({ title: label, choices, chosen, onPick });
  const words = face ?? choices.find((each) => each.value === chosen)?.label ?? "Not set";
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${words}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        hitSlop={6}
        onPress={open}
        style={({ pressed }) => [styles.picker, (pressed || disabled) && styles.dim]}
      >
        <Text style={styles.pickerText} numberOfLines={1}>
          {words}
        </Text>
        <Icon name="chevron.up.chevron.down" size={10} color={colors.muted} />
      </Pressable>
      {sheet}
    </>
  );
}

/** The widest a letter of a choice is on average, in points, before the phone's own size of text. */
const LETTER = 9;

/** One of a few choices, side by side, or under each other where a name would break; the chosen one stands out. */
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
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const view = useRef<ComponentRef<typeof View>>(null);
  // Known before it is first drawn, or the choices went from beside to under each other on the screen.
  useLayoutEffect(() => setWidth(view.current?.getBoundingClientRect().width ?? 0), []);
  const longest = Math.max(...choices.map((each) => each.label.length));
  const under = width > 0 && longest * LETTER * fontScale > width / choices.length - 12;
  return (
    <View
      ref={view}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      style={[styles.segments, under && styles.segmentsUnder]}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      {choices.map((each) => {
        const on = each.value === chosen;
        return (
          <Pressable
            key={each.label}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled }}
            disabled={disabled}
            onPress={() => onPick(each.value)}
            style={[styles.segment, under && styles.segmentUnder, on && styles.segmentOn]}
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
 * Password" cover over both (simulator check, 2026-12-11); and as a secret was saved, it asked to keep it with the
 * passwords (2026-12-30). Marked as a one-time code, iOS does neither.
 */
export function Field({
  label,
  hint,
  style,
  ...input
}: {
  label: string;
  /** What to write in it. */
  hint?: string;
} & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.detail}>{label}</Text>
      {hint === undefined ? null : <Text style={styles.hint}>{hint}</Text>}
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

/** A field of several lines, one thing on each. */
export function LinesField({
  label,
  testID,
  value,
  onChangeText,
}: {
  /** For a screen reader; what it holds stands over it. */
  label: string;
  testID: string;
  value: string;
  onChangeText: (text: string) => void;
}) {
  return (
    <TextInput
      accessibilityLabel={label}
      testID={testID}
      multiline
      value={value}
      onChangeText={onChangeText}
      style={styles.lines}
    />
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
  hint: { color: colors.muted, fontSize: 12, lineHeight: 16 },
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
  segmentsUnder: { flexDirection: "column" },
  segment: {
    flex: 1,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  // (A share of the height would be none: the row of choices has the height of what is in it.)
  segmentUnder: { flex: 0, flexBasis: "auto", paddingVertical: 4 },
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
  lines: {
    minHeight: 160,
    color: colors.text,
    fontSize: 15,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    textAlignVertical: "top",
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
