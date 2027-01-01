/** A chat's helpers (omp's subagents) in the chat list: the arrow at the end of its row, and under it a row for each. */
import type { AppClient } from "@omp-app/client";
import { SessionFilePath } from "@omp-app/contracts";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { agentRuns } from "../../ui/src/agents/agentOrder";
import { doingNow, helperName, STATE_WORDS, workedFor } from "../../ui/src/agents/helpers";
import { shortLength } from "../../ui/src/lengths";
import type { ListHold } from "../../ui/src/sidebar/listHold";
import { useHelperRows } from "../../ui/src/sidebar/useHelpers";
import { Icon } from "./chrome";
import type { HelperPlace } from "./HelperScreen";
import type { HelpersOf } from "./helperRooms";
import { useWatched } from "./inView";
import { colors } from "./theme";

/** A row's height, which grows with the phone's text size: each has the same, as a chat's block is as high as its room (`helperRooms`). */
const ROW = 44;

/** The arrow which unfolds a chat's helpers. `said`: "3 subagents, 2 working". */
export function HelpersArrow({
  said,
  open,
  onFold,
}: {
  said: string;
  open: boolean;
  onFold: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={said}
      accessibilityState={{ expanded: open }}
      onPress={onFold}
      style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}
    >
      <Icon name={open ? "chevron.down" : "chevron.right"} size={12} color={colors.muted} />
    </Pressable>
  );
}

/**
 * A chat's helpers under it: `room` rows, those that work first, each with what it does and for how long, and a row that
 * leads to all of them where there is room for more than one. Nothing is followed or read for them while the list is out
 * of sight.
 */
export function HelperLines({
  client,
  of: { chat, title, folder },
  room,
  touched,
  onOpen,
  onAll,
}: {
  client: AppClient;
  of: HelpersOf;
  room: number;
  /** A finger is on the list: the rows hold still. */
  touched: ListHold;
  onOpen: (helper: HelperPlace) => void;
  onAll: (of: HelpersOf) => void;
}) {
  const { rows, total, now } = useHelperRows(client, chat, touched, useWatched());
  const shown = rows.slice(0, room);
  const row = Math.round(ROW * Math.max(1, useWindowDimensions().fontScale));
  return (
    <View>
      {shown.map((agent) => {
        const works = agentRuns(agent);
        const name = helperName(agent.id, rows);
        const doing = (works ? doingNow(agent) : undefined) ?? STATE_WORDS[agent.status];
        const ran = workedFor(agent, now);
        const time = ran === null ? null : shortLength(ran);
        return (
          <Pressable
            key={agent.id}
            accessibilityRole="button"
            accessibilityLabel={[name, doing, time].filter((part) => part !== null).join(", ")}
            onPress={() =>
              onOpen({
                chat: chat.threadId,
                folder,
                title,
                chatFile: chat.sessionFile,
                id: agent.id,
                file: SessionFilePath.safeParse(agent.sessionFile).data ?? null,
              })
            }
            style={({ pressed }) => [styles.row, { height: row }, pressed && styles.pressed]}
          >
            <View
              style={[
                styles.dot,
                works && styles.works,
                agent.status === "failed" && styles.failed,
              ]}
            />
            <View style={styles.words}>
              <Text style={styles.name} numberOfLines={1}>
                {name}
              </Text>
              <Text style={styles.doing} numberOfLines={1}>
                {doing}
              </Text>
            </View>
            {time === null ? null : (
              <Text style={styles.time} maxFontSizeMultiplier={1.6}>
                {time}
              </Text>
            )}
          </Pressable>
        );
      })}
      <View style={{ height: (room - shown.length) * row }} />
      {room > 1 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`All ${total ?? ""} subagents of ${title}`.replace("  ", " ")}
          onPress={() => onAll({ chat, title, folder })}
          style={({ pressed }) => [styles.row, { height: row }, pressed && styles.pressed]}
        >
          <Text style={[styles.words, styles.all]} numberOfLines={1}>
            All{total === null || total === 0 ? "" : ` ${total}`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  arrow: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingLeft: 24,
    paddingRight: 8,
    borderRadius: 10,
  },
  pressed: { backgroundColor: colors.surface, opacity: 0.8 },
  words: { flex: 1 },
  name: { color: colors.text, fontSize: 14 },
  doing: { color: colors.muted, fontSize: 11 },
  time: { color: colors.muted, fontSize: 12, fontVariant: ["tabular-nums"] },
  // Under the names, past the dot.
  all: { color: colors.muted, fontSize: 14, paddingLeft: 16 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  works: { backgroundColor: colors.accent },
  failed: { backgroundColor: colors.danger },
});
