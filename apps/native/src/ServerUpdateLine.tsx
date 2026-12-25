/** The step the server's update is at: its words, and while it downloads a bar with its share. */
import { StyleSheet, Text, View } from "react-native";
import { type ServerUpdateStep, serverUpdateWords } from "./serverUpdate";
import { colors } from "./theme";

export function ServerUpdateLine({
  step,
  largest,
}: {
  step: Exclude<ServerUpdateStep, { readonly kind: "none" }>;
  /** How far its words grow with the system's text size; without it, as far as that goes. */
  largest?: number;
}) {
  const failed = step.kind === "failed";
  const words = (
    <Text
      accessibilityLiveRegion={step.kind === "downloading" ? "none" : "polite"}
      {...(largest === undefined ? {} : { maxFontSizeMultiplier: largest })}
      style={[styles.words, failed && styles.failed]}
    >
      {serverUpdateWords(step)}
    </Text>
  );
  if (step.kind !== "downloading") return words;
  const percent = step.fraction === null ? null : Math.round(step.fraction * 100);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={serverUpdateWords(step)}
      {...(percent === null ? {} : { accessibilityValue: { min: 0, max: 100, now: percent } })}
      style={styles.part}
    >
      {words}
      <View style={styles.track}>
        {/* A little of the bar before the download said how big it is, as the app's own update shows it. */}
        <View style={[styles.fill, { width: `${percent ?? 8}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  part: { gap: 8 },
  words: { color: colors.text, fontSize: 14, lineHeight: 20 },
  failed: { color: colors.danger },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3, backgroundColor: colors.accent },
});
