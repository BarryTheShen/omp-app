/**
 * Send later, from its row in ＋ and from a touch and hold on Send: after the reply under way, or as a task for this
 * chat (`apps/ui/src/chat/later.ts`). A tap on a choice sends it on its way and closes the sheet; Select a time… turns
 * the sheet to the wheels.
 */
import type { AppClient } from "@omp-app/client";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { type LaterChoice, useLaterChoices } from "../../ui/src/chat/later";
import { inAnHour } from "../../ui/src/chat/taskTime";
import { Icon } from "./chrome";
import { useKeyboardPlaceHeld } from "./KeyboardNow";
import { Sheet, SheetHead } from "./Sheet";
import { TimeWheel } from "./TimeWheel";
import { colors } from "./theme";

interface SendLaterProps {
  client: AppClient;
  /** The provider of the chat's model: the limit that resets is its own. */
  provider: string | null;
  working: boolean;
  /** The message can wait as a task: words alone, in a chat that has its first message. */
  tasks: boolean;
  /** The app knows when that limit resets: a chat whose accounts are omp's. */
  resets: boolean;
  onClose: () => void;
  onSend: (when: LaterChoice["when"]) => void;
}

export function SendLaterSheet({ visible, ...props }: SendLaterProps & { visible: boolean }) {
  useKeyboardPlaceHeld(visible);
  return (
    <Sheet visible={visible} onClose={props.onClose}>
      <Choices {...props} />
    </Sheet>
  );
}

function Choices({ client, provider, working, tasks, resets, onClose, onSend }: SendLaterProps) {
  const choices = useLaterChoices(client, provider, { working, tasks, resets });
  /** The person's own time; null while the choices show. */
  const [at, setAt] = useState<number | null>(null);
  const send = (when: LaterChoice["when"]) => {
    onClose();
    onSend(when);
  };
  if (at !== null)
    return (
      <>
        <SheetHead
          title="Select a time"
          left={{ label: "Back", onPress: () => setAt(null) }}
          right={{
            label: "Send",
            says: "Send at this time",
            disabled: at <= Date.now(),
            onPress: () => send({ kind: "at", at }),
          }}
        />
        <View style={styles.wheel}>
          <TimeWheel value={at} onChange={setAt} />
        </View>
      </>
    );
  return (
    <>
      <SheetHead title="Send later" left={{ label: "Cancel", onPress: onClose }} />
      <View style={styles.rows}>
        {choices.map((choice) => (
          <Row
            key={choice.label}
            label={choice.label}
            detail={choice.detail}
            onPress={() => send(choice.when)}
          />
        ))}
        {tasks ? (
          <Row label="Select a time…" more onPress={() => setAt(inAnHour(Date.now()))} />
        ) : (
          <Text style={styles.note}>
            Other times are available for messages without attachments, after the first reply.
          </Text>
        )}
      </View>
    </>
  );
}

function Row({
  label,
  detail = null,
  more = false,
  onPress,
}: {
  label: string;
  detail?: string | null;
  more?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail === null ? label : `${label}, ${detail}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Text style={[styles.label, more && styles.more]}>{label}</Text>
      {detail === null ? null : <Text style={styles.detail}>{detail}</Text>}
      {more ? <Icon name="chevron.right" size={13} color={colors.muted} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  rows: { paddingHorizontal: 20, paddingTop: 8 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { opacity: 0.6 },
  label: { flex: 1, color: colors.text, fontSize: 17 },
  more: { color: colors.accent, fontWeight: "600" },
  detail: { color: colors.muted, fontSize: 16, fontVariant: ["tabular-nums"] },
  note: { color: colors.muted, fontSize: 14, lineHeight: 20, paddingVertical: 14 },
  wheel: { paddingHorizontal: 12, paddingTop: 24 },
});
