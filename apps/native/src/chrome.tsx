/**
 * The floating parts of the design (`.data/docs/ios-app/RN-DESIGN.md`, after the ChatGPT, Claude and Notion apps):
 * iOS's own symbols, and round frosted buttons over the transcript.
 */
import { BlurView } from "expo-blur";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import type { ReactNode } from "react";
import { Pressable, type StyleProp, StyleSheet, type ViewStyle } from "react-native";
import { colors } from "./theme";

export type IconName = SymbolViewProps["name"];

export function Icon({
  name,
  size = 20,
  color = colors.text,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  return <SymbolView name={name} size={size} tintColor={color} />;
}

/** A frosted surface: what is under it shows through, blurred. */
export function Glass({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <BlurView intensity={50} tint="systemChromeMaterialDark" style={[styles.glass, style]}>
      {children}
    </BlurView>
  );
}

/** A 40 pt round frosted button holding one symbol. */
export function RoundButton({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => pressed && styles.pressed}
    >
      <Glass style={styles.round}>
        <Icon name={icon} size={18} />
      </Glass>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  glass: { overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  round: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.6 },
});
