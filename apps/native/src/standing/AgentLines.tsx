/** An agent's row in the chat list, which opens its page, and under it the rows of its open jobs' chats. */
import type { AgentId, FolderPath, ThreadId } from "@omp-app/contracts";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { AgentMark, JobChat } from "../../../ui/src/standing/words";
import { Icon } from "../chrome";
import { HelpersArrow } from "../HelperLines";
import { colors } from "../theme";

/**
 * One agent, with what it does now or what wakes it next and what it used in seven days. Its values are plain: it is drawn
 * again only for another.
 */
export const AgentLine = memo(function AgentLine({
  id,
  name,
  line,
  used,
  label,
  mark,
  onOpen,
}: {
  id: AgentId;
  name: string;
  line: string;
  /** In dollars; null: nothing yet. */
  used: string | null;
  /** The row as a screen reader says it. */
  label: string;
  mark: AgentMark;
  onOpen: (id: AgentId) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => onOpen(id)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.words}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        <Text style={[styles.line, mark === "asks" && styles.asks]} numberOfLines={1}>
          {line}
        </Text>
      </View>
      {used === null ? null : <Text style={styles.used}>{used}</Text>}
      <AgentSign mark={mark} />
    </Pressable>
  );
});

/** The chat of one of its open jobs. */
export const JobLine = memo(function JobLine({
  chat,
  folder,
  title,
  mark,
  label,
  current,
  helpers,
  unfolded,
  onOpen,
  onHelpers,
}: JobChat & {
  /** The chat in front. */
  current: boolean;
  /** "3 subagents, 2 working"; null: it had none lately. */
  helpers: string | null;
  /** They show under it. */
  unfolded: boolean;
  onOpen: (chat: ThreadId, folder: FolderPath) => void;
  onHelpers: (chat: ThreadId) => void;
}) {
  return (
    <View style={[styles.job, current && styles.current]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={helpers === null ? label : `${label}, ${helpers}`}
        onPress={() => onOpen(chat, folder)}
        style={({ pressed }) => [styles.row, styles.jobRow, pressed && styles.pressed]}
      >
        <View style={styles.words}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          {helpers === null ? null : (
            <Text style={styles.line} numberOfLines={1}>
              {helpers}
            </Text>
          )}
        </View>
        <AgentSign mark={mark} />
      </Pressable>
      {helpers === null ? null : (
        <HelpersArrow said={helpers} open={unfolded} onFold={() => onHelpers(chat)} />
      )}
    </View>
  );
});

/** The sign of what it does, at the row's end as a chat's is, and the same for the same things. */
export function AgentSign({ mark }: { mark: AgentMark }) {
  if (mark === "asks")
    return <Icon name="questionmark.circle.fill" size={16} color={colors.warning} />;
  if (mark === "working") return <View style={styles.dot} />;
  if (mark === "waiting") return <Icon name="clock" size={14} color={colors.muted} />;
  if (mark === "off") return <Icon name="power" size={14} color={colors.muted} />;
  return null;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  job: { flexDirection: "row", alignItems: "center", borderRadius: 10 },
  jobRow: { flex: 1, paddingLeft: 24 },
  current: { backgroundColor: colors.surface },
  pressed: { backgroundColor: colors.surface, opacity: 0.8 },
  words: { flex: 1, gap: 1 },
  name: { color: colors.text, fontSize: 16 },
  title: { color: colors.text, fontSize: 15 },
  line: { color: colors.muted, fontSize: 11 },
  asks: { color: colors.warning },
  used: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
});
