/**
 * A Workbench thread's head, kept in reach: a bar pinned above the timeline with what the head says in one line (open
 * or closed, Waiting on you, the kind, the steps as "3/5" with a bar, when its work is there, the tags there is room
 * for), and a tap on it (or on the title in the top bar) opens the whole head in a sheet: rename, kind, tags, steps,
 * links, the parent and sub-threads, Close thread or Reopen. The head scrolled away with the timeline, so a long thread
 * hid it.
 */
import type { WorkThreadSummary } from "@omp-app/contracts";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Due } from "../../ui/src/panels/workbench/etas";
import { isOpen, waitsOnYou } from "../../ui/src/panels/workbench/threads";
import { kindLabel, STATE_LABELS } from "../../ui/src/panels/workbench/words";
import { Icon } from "./chrome";
import { Sheet, SheetHead } from "./Sheet";
import { colors } from "./theme";
import { DueText, KindMark, LARGEST, ProgressLine } from "./threadMarks";

export function ThreadBar({
  summary,
  due,
  plan,
  onOpen,
}: {
  readonly summary: WorkThreadSummary;
  readonly due: Due | null;
  /** How its plan stands (`usePlanWords`), on a line of its own. */
  readonly plan: string | null;
  readonly onOpen: () => void;
}): ReactNode {
  const tags = summary.tags ?? [];
  const open = isOpen(summary);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${summary.title}: details${plan === null ? "" : `. ${plan}`}`}
      accessibilityHint="Shows the thread's title, kind, tags, steps and links"
      onPress={onOpen}
      style={({ pressed }) => [styles.bar, pressed && styles.pressed]}
    >
      {plan === null ? null : (
        <Text style={styles.small} numberOfLines={1} maxFontSizeMultiplier={LARGEST}>
          {plan}
        </Text>
      )}
      <View style={styles.row}>
        <View style={[styles.badge, open ? styles.open : styles.closed]}>
          <Text
            style={[styles.badgeText, open ? styles.openText : styles.closedText]}
            maxFontSizeMultiplier={LARGEST}
          >
            {STATE_LABELS[summary.state]}
          </Text>
        </View>
        {waitsOnYou(summary) ? (
          <Text style={styles.waits} numberOfLines={1} maxFontSizeMultiplier={LARGEST}>
            Waiting for you
          </Text>
        ) : null}
        <View style={styles.kind}>
          <KindMark kind={summary.kind} size={12} />
          <Text style={styles.small} numberOfLines={1} maxFontSizeMultiplier={LARGEST}>
            {kindLabel(summary.kind)}
          </Text>
        </View>
        {summary.progress === null ? null : <ProgressLine progress={summary.progress} />}
        <DueText due={due} />
        {/* A tag there is no room for goes to the next line, which is not seen: a tag is shown whole or not at all. */}
        <View style={styles.tags}>
          {tags.map((tag) => (
            <Text key={tag} style={styles.tag} numberOfLines={1} maxFontSizeMultiplier={LARGEST}>
              {tag}
            </Text>
          ))}
        </View>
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
    <Sheet visible={open} onClose={onClose}>
      <SheetHead title="Thread" right={{ label: "Done", onPress: onClose }} />
      {/* A choice made while the keyboard is up counts at the first tap, also in what opens over it (`ThreadChats`). */}
      <ScrollView
        automaticallyAdjustsScrollIndicatorInsets={false}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </Sheet>
  );
}

/** The top bar's title: the thread's, a tap away from its details. */
export function ThreadTitleButton({
  title,
  maxWidth,
  onPress,
}: {
  readonly title: string;
  readonly maxWidth: number;
  readonly onPress: () => void;
}): ReactNode {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}: details`}
      onPress={onPress}
      hitSlop={6}
      style={[styles.titleButton, { maxWidth }]}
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
    gap: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  pressed: { opacity: 0.6 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  badge: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: 9, flexShrink: 0 },
  open: { backgroundColor: "rgba(111,191,115,0.16)" },
  closed: { backgroundColor: colors.surface },
  badgeText: { fontSize: 11, fontWeight: "600" },
  openText: { color: "#6fbf73" },
  closedText: { color: colors.muted },
  waits: { color: colors.warning, fontSize: 11, fontWeight: "600", flexShrink: 0 },
  kind: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 },
  small: { color: colors.muted, fontSize: 12 },
  tags: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    height: 20,
    paddingTop: 2,
    overflow: "hidden",
  },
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
  titleButton: { flexDirection: "row", alignItems: "center", gap: 5 },
  titleText: { color: colors.text, fontSize: 17, fontWeight: "600", flexShrink: 1 },
});
