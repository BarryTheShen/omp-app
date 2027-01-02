/**
 * The day's briefing at the top of the dashboard's Overview, as the web's (`DashboardBriefing`): written by the server
 * each morning at 9:00, in tiers (what needs you, in progress, done, quiet); a tap on a thread's title opens the thread
 * (`NamedThreads`).
 */
import type { WorkThreadList } from "@omp-app/contracts";
import { StyleSheet, Text, View } from "react-native";
import { atMoment } from "../../../ui/src/clock";
import { Md } from "../Rows";
import { colors } from "../theme";

export function BriefingPart({ list }: { list: WorkThreadList | null }) {
  const briefing = list?.briefing ?? null;
  if (list === null) return null;
  return (
    <View style={styles.part}>
      <Text style={styles.title}>Briefing</Text>
      {briefing === null ? (
        <Text style={styles.muted}>
          No briefing yet. The first one is written at 9:00 in the morning.
        </Text>
      ) : (
        <>
          <Text style={styles.muted}>Written {atMoment(briefing.at)}</Text>
          <Md text={briefing.text} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  part: {
    gap: 6,
    padding: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  title: { color: colors.text, fontSize: 17, fontWeight: "600" },
  muted: { color: colors.muted, fontSize: 13 },
});
