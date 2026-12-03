/** A Workbench thread's marks, as the omp app draws them: its kind's sign, and how far its work is. */
import type { WorkThreadKind, WorkThreadProgress } from "@omp-app/contracts";
import { StyleSheet, Text, View } from "react-native";
import type { Lit } from "../../ui/src/panels/workbench/threads";
import { Icon, type IconName } from "./chrome";
import { colors } from "./theme";

/** Each kind's sign, as a repository's labels: seen at a glance in the list and the thread's head. */
const KIND_ICONS: Record<WorkThreadKind, IconName> = {
  new: "circle.dashed",
  bug: "ladybug",
  feature: "sparkles",
  task: "checklist",
  question: "questionmark.bubble",
  briefing: "newspaper",
};

/** What lights a thread's sign: amber when it waits on you, the accent with news, else quiet. */
export const litTint = (lit: Lit): string =>
  lit === "waits" ? colors.warning : lit === "news" ? colors.accent : colors.muted;

export function KindMark({
  kind,
  color = colors.muted,
  size = 14,
}: {
  kind: WorkThreadKind;
  color?: string;
  size?: number;
}) {
  return <Icon name={KIND_ICONS[kind]} size={size} color={color} />;
}

/** "3/5" and a bar. */
export function ProgressLine({ progress }: { progress: WorkThreadProgress }) {
  const share = progress.total === 0 ? 0 : Math.min(1, progress.done / progress.total);
  return (
    <View
      style={styles.progress}
      accessibilityLabel={`${progress.done} of ${progress.total} steps`}
    >
      <Text style={styles.count}>
        {progress.done}/{progress.total}
      </Text>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${share * 100}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  progress: { flexDirection: "row", alignItems: "center", gap: 6 },
  count: { color: colors.muted, fontSize: 12, fontVariant: ["tabular-nums"] },
  track: {
    width: 64,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    overflow: "hidden",
  },
  fill: { height: 4, borderRadius: 2, backgroundColor: colors.accent },
});
