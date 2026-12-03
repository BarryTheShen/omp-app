/**
 * The day's briefing at the top of the dashboard's Overview, as the web's (`DashboardBriefing`): written by the server
 * each morning at 9:00, in tiers (what needs you, in progress, done, quiet); a tap on a thread's title opens the thread.
 */
import type { WorkThreadList, WorkThreadSummary } from "@omp-app/contracts";
import { StyleSheet, Text, View } from "react-native";
import { ThreadLinks } from "../links";
import { Md } from "../Rows";
import { colors } from "../theme";

const WHEN = new Intl.DateTimeFormat("en", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function BriefingPart({
  list,
  onOpenThread,
}: {
  list: WorkThreadList | null;
  onOpenThread: (thread: WorkThreadSummary) => void;
}) {
  const briefing = list?.briefing ?? null;
  if (list === null) return null;
  return (
    <View style={styles.part}>
      <Text style={styles.title}>Briefing</Text>
      {briefing === null ? (
        <Text style={styles.muted}>
          No briefing yet: the first is written at 9:00 in the morning.
        </Text>
      ) : (
        <>
          <Text style={styles.muted}>Written {WHEN.format(briefing.at)}</Text>
          <ThreadLinks
            onOpenThread={(id) => {
              const thread = list.threads.find((each) => each.id === id);
              if (thread !== undefined) onOpenThread(thread);
            }}
          >
            <Md text={briefing.text} />
          </ThreadLinks>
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
