/** A chat's request for a computer, and a chat's access that runs: what each may do, to read, with what takes it away. */
import type { AccessActivity, AccessAsk, AccessWork } from "@omp-app/contracts";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { clock } from "../../ui/src/clock";
import { longLength } from "../../ui/src/lengths";
import { folderName } from "../../ui/src/panels/access/points";
import { timeLeft } from "../../ui/src/panels/access/time";
import { Button, kit } from "./dashboard/kit";
import { colors } from "./theme";

/** Characters that reorder the text around them: shown, they could hide a part of what is asked for. */
const plain = (text: string): string => text.replace(/[\u202A-\u202E\u2066-\u2069]/g, "");

function Card({ color, children }: { color: string; children: ReactNode }) {
  return <View style={[kit.card, styles.card, { borderLeftColor: color }]}>{children}</View>;
}

/** What a chat asks for. It is allowed only at the computer itself. */
export function RequestCard({
  ask,
  alias,
  onDeny,
}: {
  ask: AccessAsk;
  alias: string;
  onDeny: () => void;
}) {
  return (
    <Card color={colors.warning}>
      <Text style={kit.text}>“{plain(ask.chat)}”</Text>
      <Text style={kit.muted}>{plain(ask.why)}</Text>
      <Text style={kit.note}>• Run commands for {longLength(ask.minutes * 60_000)}</Text>
      {ask.folders.map(({ path, write }) => (
        <Text key={path} style={kit.note}>
          • {write ? "Read and change" : "Read"} {plain(path)}
        </Text>
      ))}
      {ask.sudoMinutes === null ? null : (
        <Text style={kit.note}>
          • Administrator rights (sudo) for {longLength(ask.sudoMinutes * 60_000)}
        </Text>
      )}
      <Text style={kit.note}>To allow this request, open the app on {alias}.</Text>
      <View style={kit.row}>
        <Button label="Deny" accessibilityLabel={`Deny “${plain(ask.chat)}”`} onPress={onDeny} />
      </View>
    </Card>
  );
}

/** How many of a job's last runs its card shows. */
const SHOWN = 3;

/** A chat's access: what it may do, how long still, its last commands, and its end. */
export function JobCard({
  job,
  runs,
  onOpenChat,
  onEnd,
}: {
  job: AccessWork["jobs"][number];
  /** The runs on its computer, newest first. */
  runs: readonly AccessActivity[];
  onOpenChat: () => void;
  onEnd: () => void;
}) {
  const mine = runs.filter(({ threadId }) => threadId === job.threadId);
  const shown = [
    ...mine.filter(({ record }) => record.endedAt === null),
    ...mine.filter(({ record }) => record.endedAt !== null),
  ].slice(0, SHOWN);
  const may = [
    `Commands, ${timeLeft(job.until)}`,
    ...job.folders.map(
      (folder) => `${plain(folderName(folder))}${folder.write ? "" : " (read only)"}`,
    ),
    ...(job.sudoUntil === null ? [] : [`sudo, ${timeLeft(job.sudoUntil)}`]),
  ];
  return (
    <Card color={colors.accent}>
      <Text style={kit.text}>“{plain(job.chat)}”</Text>
      <Text style={kit.muted}>{may.join(" · ")}</Text>
      {shown.map(({ record }) => (
        <Text key={record.seq} style={styles.run} numberOfLines={1}>
          {record.endedAt === null ? "Now" : clock(record.startedAt)} {plain(record.command)}
        </Text>
      ))}
      <View style={kit.row}>
        <Button
          label="End access"
          accessibilityLabel={`End the access of “${plain(job.chat)}”`}
          onPress={onEnd}
        />
        <Button
          label="Open chat"
          accessibilityLabel={`Open “${plain(job.chat)}”`}
          onPress={onOpenChat}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { borderLeftWidth: 4 },
  run: { color: colors.muted, fontSize: 12, fontFamily: "Menlo" },
});
