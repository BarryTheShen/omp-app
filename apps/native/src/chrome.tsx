/**
 * The floating parts of the design (`.data/docs/ios-app/RN-DESIGN.md`, after the ChatGPT, Claude and Notion apps):
 * iOS's own symbols, and round frosted buttons over the transcript.
 */
import { BlurView } from "expo-blur";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { memo, type ReactNode } from "react";
import { Pressable, type StyleProp, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { zz } from "./diagnostics";
import { colors, themeMode } from "./theme";

export type IconName = SymbolViewProps["name"];

export const Icon = memo(function Icon({
  name,
  size = 20,
  color = colors.text,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  return <SymbolView name={name} size={size} tintColor={color} />;
});

/** A frosted surface: what is under it shows through, blurred. */
export function Glass({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <BlurView
      intensity={50}
      tint={themeMode() === "light" ? "systemChromeMaterialLight" : "systemChromeMaterialDark"}
      style={[styles.glass, style]}
    >
      {children}
    </BlurView>
  );
}

/** How many weak blurs the top fade stacks, and how strong each is. */
const FADE_LAYERS = 8;
const FADE_EACH = 7;

/**
 * The frosted fade at the top of the screen, behind the clock and the top buttons: the blur is strongest at the screen's
 * edge and thins out downward, with no line where it ends, as iOS's own bars. Weak blurs are stacked, each shorter than
 * the one before, so every step down drops one weak layer (a blur behind a gradient mask stops working on iOS).
 */
export const TopFade = memo(function TopFade({ height }: { height: number }) {
  return (
    <View pointerEvents="none" style={[styles.fade, { height }]}>
      {Array.from({ length: FADE_LAYERS }, (_, at) => (
        <BlurView
          // biome-ignore lint/suspicious/noArrayIndexKey: the layers are fixed and never reorder
          key={at}
          intensity={FADE_EACH}
          tint={themeMode() === "light" ? "light" : "dark"}
          style={[styles.fadeLayer, { height: height * (1 - at / FADE_LAYERS) }]}
        />
      ))}
    </View>
  );
});

/**
 * A 40 pt round frosted button holding one symbol; with `badge`, what waits behind it: an amber count of what waits on
 * you, or an accent dot for something new (the web's lit panel buttons, `litOf`).
 */
export const RoundButton = memo(function RoundButton({
  icon,
  label,
  onPress,
  badge,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  badge?: { readonly kind: "waits"; readonly count: number } | { readonly kind: "news" } | null;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        badge == null
          ? label
          : badge.kind === "waits"
            ? `${label}, ${badge.count} waiting for you`
            : `${label}, something new`
      }
      onPress={() => {
        zz("press", label);
        onPress();
      }}
      onPressIn={() => zz("in", label)}
      onPressOut={() => zz("out", label)}
      onTouchCancel={() => zz("cancel", label)}
      onTouchEnd={() => zz("end", label)}
      hitSlop={6}
      style={({ pressed }) => pressed && styles.pressed}
    >
      <Glass style={styles.round}>
        <Icon name={icon} size={18} />
      </Glass>
      {badge == null ? null : badge.kind === "waits" ? (
        <View style={styles.count} pointerEvents="none">
          <Text style={styles.countText}>{badge.count}</Text>
        </View>
      ) : (
        <View style={styles.dot} pointerEvents="none" />
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  glass: { overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  fade: { position: "absolute", top: 0, left: 0, right: 0 },
  fadeLayer: { position: "absolute", top: 0, left: 0, right: 0 },
  round: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.6 },
  count: {
    position: "absolute",
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.warning,
  },
  countText: { color: colors.background, fontSize: 11, fontWeight: "700" },
  dot: {
    position: "absolute",
    top: 2,
    right: 2,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: colors.accent,
  },
});
