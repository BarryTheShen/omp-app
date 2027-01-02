/**
 * The dashboard's small pieces: a button, a chat's state dot, the colours of a chart's series (the web app's are CSS
 * variables, `apps/ui/src/dashboard/palette.ts`), and its texts.
 */
import type { RunningChat } from "@omp-app/contracts";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Icon } from "../chrome";
import { colors } from "../theme";

/** A running chat's dot, by what it does. */
export const STATE_COLOR: Record<RunningChat["state"], string> = {
  working: colors.accent,
  waiting: colors.warning,
  paused: colors.muted,
  idle: colors.border,
};

/** One colour per series of a chart, in turn. */
const SERIES = [
  "#c98a1a",
  "#6aa8e8",
  "#7cc08a",
  "#c58ad8",
  "#e28f6b",
  "#5fc0c0",
  "#d6c35a",
  "#a0a7b4",
];
export const seriesColor = (index: number): string => SERIES[index % SERIES.length] as string;

export function Dot({ color }: { color: string }) {
  return <View style={[styles.dot, { backgroundColor: color }]} />;
}

export function Button({
  label,
  onPress,
  disabled = false,
  primary = false,
  danger = false,
  tall = false,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  /** It ends or removes something. */
  danger?: boolean;
  /** As high as a finger needs, where it stands beside a row. */
  tall?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={{ top: 5, bottom: 5, left: 4, right: 4 }}
      style={({ pressed }) => [
        styles.button,
        primary && styles.primary,
        tall && styles.tall,
        (pressed || disabled) && styles.dim,
      ]}
    >
      <Text style={[styles.buttonText, primary && styles.primaryText, danger && styles.dangerText]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A row that opens something: a dot of its state (none without a colour), its name, and a line under it. */
export function Row({
  color,
  title,
  under,
  label = title,
  onPress,
}: {
  color?: string;
  title: string;
  under?: string;
  /** What a screen reader says of it, when not its name. */
  label?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={under}
      onPress={onPress}
      style={({ pressed }) => [styles.open, pressed && styles.dim]}
    >
      {color === undefined ? null : <Dot color={color} />}
      <View style={styles.names}>
        <Text style={kit.text} numberOfLines={2}>
          {title}
        </Text>
        {under === undefined ? null : (
          <Text style={kit.note} numberOfLines={1}>
            {under}
          </Text>
        )}
      </View>
      <Icon name="chevron.right" size={12} color={colors.muted} />
    </Pressable>
  );
}

/** A part's heading. */
export function Heading({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={styles.heading}>
      <Text style={styles.headingText}>{children}</Text>
      {right}
    </View>
  );
}

export const kit = StyleSheet.create({
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  note: { color: colors.muted, fontSize: 12 },
  text: { color: colors.text, fontSize: 15 },
  problem: { color: colors.danger, fontSize: 13 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  grow: { flex: 1 },
  wrap: { flexWrap: "wrap" },
  card: {
    gap: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  part: { gap: 14, padding: 16, paddingBottom: 48 },
});

const styles = StyleSheet.create({
  dot: { width: 8, height: 8, borderRadius: 4 },
  // A label longer than the row wraps inside its button, in the middle; without `flexShrink` the button ran off the card.
  button: {
    flexShrink: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 34,
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tall: { minHeight: 44 },
  open: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52 },
  names: { flex: 1, gap: 2 },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  dim: { opacity: 0.55 },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: "500", textAlign: "center" },
  primaryText: { color: colors.onAccent, fontWeight: "600" },
  dangerText: { color: colors.danger },
  heading: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 },
  headingText: { flex: 1, color: colors.text, fontSize: 17, fontWeight: "700" },
});
