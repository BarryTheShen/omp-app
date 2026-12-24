/**
 * A Workbench thread's head, kept in reach: a bar pinned above the timeline with what the head says in one line (open
 * or closed, Waiting on you, the kind, the steps as "3/5" with a bar, when its work is there, the first tags), and a tap
 * on it (or on the title in the top bar) opens the whole head in a sheet: rename, kind, tags, steps, links, the parent
 * and sub-threads, Close thread or Reopen. The head scrolled away with the timeline, so a long thread hid it.
 */
import type { WorkThreadSummary } from "@omp-app/contracts";
import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Due } from "../../ui/src/panels/workbench/etas";
import { isOpen, waitsOnYou } from "../../ui/src/panels/workbench/threads";
import { kindLabel, STATE_LABELS } from "../../ui/src/panels/workbench/words";
import { Icon } from "./chrome";
import { colors } from "./theme";
import { DueText, KindMark, ProgressLine } from "./threadMarks";

/** How many tags the bar names before "+N". */
const TAGS_SHOWN = 2;

export function ThreadBar({
  summary,
  due,
  onOpen,
}: {
  readonly summary: WorkThreadSummary;
  readonly due: Due | null;
  readonly onOpen: () => void;
}): ReactNode {
  const tags = summary.tags ?? [];
  const open = isOpen(summary);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${summary.title}: details`}
      accessibilityHint="Shows the thread's title, kind, tags, steps and links"
      onPress={onOpen}
      style={({ pressed }) => [styles.bar, pressed && styles.pressed]}
    >
      <View style={styles.row}>
        <View style={[styles.badge, open ? styles.open : styles.closed]}>
          <Text style={[styles.badgeText, open ? styles.openText : styles.closedText]}>
            {STATE_LABELS[summary.state]}
          </Text>
        </View>
        {waitsOnYou(summary) ? <Text style={styles.waits}>Waiting on you</Text> : null}
        <View style={styles.kind}>
          <KindMark kind={summary.kind} size={12} />
          <Text style={styles.small}>{kindLabel(summary.kind)}</Text>
        </View>
        {summary.progress === null ? null : (
          <View style={styles.progress}>
            <ProgressLine progress={summary.progress} />
          </View>
        )}
        <DueText due={due} />
        {tags.slice(0, TAGS_SHOWN).map((tag) => (
          <Text key={tag} style={styles.tag} numberOfLines={1}>
            {tag}
          </Text>
        ))}
        {tags.length > TAGS_SHOWN ? (
          <Text style={styles.small}>+{tags.length - TAGS_SHOWN}</Text>
        ) : null}
        <View style={styles.grow} />
        <Icon name="chevron.down" size={11} color={colors.muted} />
      </View>
    </Pressable>
  );
}

/** The whole head in a sheet, over the thread. */
export function ThreadHeadSheet({
  open,
  onClose,
  children,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.sheet}>
        <View style={styles.sheetTop}>
          <Text style={styles.sheetTitle} accessibilityRole="header">
            Thread
          </Text>
          <Pressable accessibilityRole="button" onPress={onClose} hitSlop={8}>
            <Text style={styles.done}>Done</Text>
          </Pressable>
        </View>
        {/* A choice made while the keyboard is up counts at the first tap, also in what opens over it (`ThreadChats`). */}
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

/** The top bar's title: the thread's, a tap away from its details. */
export function ThreadTitleButton({
  title,
  onPress,
}: {
  readonly title: string;
  readonly onPress: () => void;
}): ReactNode {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}: details`}
      onPress={onPress}
      hitSlop={6}
      style={styles.titleButton}
    >
      <Text style={styles.titleText} numberOfLines={1}>
        {title}
      </Text>
      <Icon name="chevron.down" size={10} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  pressed: { opacity: 0.6 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, overflow: "hidden" },
  grow: { flex: 1 },
  badge: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: 9 },
  open: { backgroundColor: "rgba(111,191,115,0.16)" },
  closed: { backgroundColor: colors.surface },
  badgeText: { fontSize: 11, fontWeight: "600" },
  openText: { color: "#6fbf73" },
  closedText: { color: colors.muted },
  waits: { color: colors.warning, fontSize: 11, fontWeight: "600" },
  kind: { flexDirection: "row", alignItems: "center", gap: 4 },
  small: { color: colors.muted, fontSize: 12 },
  progress: { width: 74 },
  tag: {
    maxWidth: 80,
    color: colors.text,
    fontSize: 11,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: colors.surface,
  },
  sheet: { flex: 1, backgroundColor: colors.background },
  sheetTop: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  sheetTitle: { flex: 1, color: colors.muted, fontSize: 13, fontWeight: "600" },
  done: { color: colors.accent, fontSize: 17, fontWeight: "600" },
  titleButton: { flexDirection: "row", alignItems: "center", gap: 5, maxWidth: 240 },
  titleText: { color: colors.text, fontSize: 17, fontWeight: "600", flexShrink: 1 },
});
