/**
 * What waits above the box, as the omp app shows it: the messages in omp's queues (a steer goes in after the running
 * step, a follow-up after the turn; Edit takes one back into the box, pictures included; a notice is not yours to
 * take). Each says what it is; no line over them counts them (the owner, 2026-12-26: too much room).
 */
import { attachedSummary, withNamesAlone } from "@omp-app/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { ChatQueue, GoingMessage } from "../../ui/src/chat/store";
import { useLate } from "../../ui/src/late";
import { useBoxSized } from "./boxSized";
import { PILL_TYPE_MOST, useHasPills } from "./ChatPills";
import type { NativeChat } from "./chat";
import { Glass, Icon } from "./chrome";
import { BOX_SIDE } from "./MessageBox";
import { PILL_GAP, pillWidth } from "./pillWords";
import { queuedMessages } from "./queued";
import { colors } from "./theme";
import { useTightRoom } from "./tightRoom";

/** The rows shown until all are asked for; the rest are counted. */
const SHOWN = 3;
/** The room at both ends of the pills' row. */
const ROW_SIDE = 8;

/** A message still on its way into the queue says so once that takes longer than on a good line. */
function Sending() {
  return useLate() ? <Text style={styles.kind}>Sending…</Text> : null;
}

interface Queued {
  queue: ChatQueue;
  going: readonly GoingMessage[];
  onEdit: (message: string, queue: "steering" | "followUp") => void;
}

/**
 * The chat's pills and, under them, the messages that wait. With the keyboard up both take one row: a last pill counts
 * the messages, and a tap on it shows them (the owner, 2026-12-26: with the keyboard up the room is the tightest).
 * `pills` draws the chat's in the points that are left for them.
 */
export function RowsAbove({
  chat,
  pills,
  ...queued
}: Queued & { chat: NativeChat; pills: (room: number) => ReactNode }) {
  const tight = useTightRoom();
  const { width, fontScale } = useWindowDimensions();
  // As wide as the screen less the box's sides until it is laid out: in a pane of a wide screen it is less.
  const [row, setRow] = useState(width - 2 * BOX_SIDE);
  const pilled = useHasPills(chat);
  const [asked, setAsked] = useState(false);
  useBoxSized();
  useEffect(() => {
    if (!tight) setAsked(false);
  }, [tight]);
  const waits = queuedMessages(queued.queue, queued.going).length;
  // One message with no pill beside it takes no less room as a pill.
  const folds = tight && (pilled ? waits > 0 : waits > 1);
  const said = `${waits} waiting`;
  const beside = folds ? PILL_GAP + pillWidth([said], Math.min(fontScale, PILL_TYPE_MOST)) : 0;
  return (
    <>
      {pilled || folds ? (
        <View
          style={styles.pills}
          onLayout={({ nativeEvent }) => setRow(Math.round(nativeEvent.layout.width))}
        >
          {pills(row - 2 * ROW_SIDE - beside)}
          {folds ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: asked }}
              accessibilityLabel={`${waits === 1 ? "1 message queued" : `${waits} messages queued`}, ${asked ? "hide" : "show"}`}
              onPress={() => setAsked(!asked)}
              hitSlop={6}
              style={({ pressed }) => pressed && styles.pressed}
            >
              <Glass style={styles.pill}>
                <Icon name="text.bubble" size={12} color={colors.muted} />
                <Text style={styles.count} numberOfLines={1} maxFontSizeMultiplier={PILL_TYPE_MOST}>
                  {said}
                </Text>
              </Glass>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {folds && !asked ? null : <QueueRows {...queued} />}
    </>
  );
}

function QueueRows({ queue, going, onEdit }: Queued) {
  const items = queuedMessages(queue, going);
  // All of them, in a box that scrolls once it is full.
  const [all, setAll] = useState(false);
  useBoxSized();
  if (items.length === 0) return null;
  return (
    <View style={styles.rows}>
      <ScrollView
        automaticallyAdjustsScrollIndicatorInsets={false}
        style={styles.list}
        contentContainerStyle={styles.rows}
        keyboardShouldPersistTaps="handled"
      >
        {(all ? items : items.slice(0, SHOWN)).map((item) => {
          const words =
            item.notice !== null ? withNamesAlone(item.notice.text) : attachedSummary(item.message);
          return (
            <View key={item.key} style={styles.row}>
              <Text style={styles.kind}>
                {item.notice !== null
                  ? "Notice"
                  : item.queue === "steering"
                    ? "Steer"
                    : "Follow-up"}
              </Text>
              <Text style={styles.words} numberOfLines={1}>
                {words}
                {item.pictures > 0 ? `  · ${item.pictures} 🖼` : ""}
              </Text>
              {item.going ? <Sending /> : null}
              {item.notice === null && !item.taken ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Edit queued message: ${words}`}
                  onPress={() => onEdit(item.message, item.queue)}
                  hitSlop={8}
                  style={styles.edit}
                >
                  <Icon name="pencil" size={13} color={colors.muted} />
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
      {items.length > SHOWN ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: all }}
          onPress={() => setAll(!all)}
          hitSlop={8}
        >
          <Text style={styles.more}>{all ? "Show fewer" : `and ${items.length - SHOWN} more`}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pills: {
    flexDirection: "row",
    alignItems: "center",
    gap: PILL_GAP,
    paddingHorizontal: ROW_SIDE,
    paddingBottom: 6,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    overflow: "hidden",
  },
  count: { color: colors.text, fontSize: 13, fontVariant: ["tabular-nums"] },
  pressed: { opacity: 0.6 },
  rows: { gap: 4 },
  // About six rows; more than that scroll, so the chat stays in sight above them.
  list: { flexGrow: 0, maxHeight: 220 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 34,
    paddingLeft: 12,
    paddingRight: 4,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  kind: { color: colors.muted, fontSize: 12 },
  words: { flex: 1, color: colors.text, fontSize: 14 },
  edit: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  more: { alignSelf: "center", color: colors.muted, fontSize: 12 },
});
