/**
 * New thread, as the omp app's form: a title, its kind (New by default: the chat sorts it), and details if wanted; it
 * opens in this chat's Workbench, and this chat is told.
 */
import type { AppClient } from "@omp-app/client";
import type { ThreadId, WorkThreadSummary } from "@omp-app/contracts";
import { Alert, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { formBack, useKeptValue } from "../../ui/src/panels/workbench/kept";
import { EMPTY_FORM, keptForm } from "../../ui/src/panels/workbench/keptForms";
import { OPENS_WITHIN_MS } from "../../ui/src/panels/workbench/outbox";
import { outboxOf } from "../../ui/src/panels/workbench/threads";
import { KINDS } from "../../ui/src/panels/workbench/words";
import { colors } from "./theme";
import { KindMark } from "./threadMarks";

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

interface Shown {
  client: AppClient;
  chatId: ThreadId;
  onClose: () => void;
  /** The thread is open, a moment after the press. */
  onOpened: (summary: WorkThreadSummary) => void;
}

export function NewThreadSheet({ visible, ...shown }: Shown & { visible: boolean }) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={shown.onClose}
    >
      <Form {...shown} />
    </Modal>
  );
}

/** The form itself, kept until the thread is on its way, as the web's form is and under its key. */
function Form({ client, chatId, onClose, onOpened }: Shown) {
  const box = `new:${chatId}` as const;
  const [form, keep, forget] = useKeptValue(client, box, EMPTY_FORM, keptForm);
  const { title, kind, text: details } = form;
  /**
   * As the box sends: the thread is in the list from the press on, marked "Sending…", and goes on also after a restart
   * of the app (`outbox.ts`). It waited here for as long as the line took, and then opened over whatever was on screen.
   */
  const open = () => {
    if (title.trim() === "") return;
    const post = { title: title.trim(), kind, text: details.trim() };
    const pressed = Date.now();
    forget();
    onClose();
    outboxOf(client)
      .send({
        kind: "thread",
        chat: chatId,
        title: post.title,
        formKind: kind,
        text: post.text,
        images: [],
        box,
      })
      .then(
        (summary) => {
          if (Date.now() - pressed < OPENS_WITHIN_MS) onOpened(summary);
        },
        (failure: unknown) => {
          void formBack(client, box, post);
          Alert.alert(
            "The thread was not opened",
            `${say(failure)} What you wrote is in the New thread form.`,
          );
        },
      );
  };
  return (
    <View style={styles.sheet}>
      <View style={styles.head}>
        <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
          <Text style={styles.cancel}>Cancel</Text>
        </Pressable>
        <Text style={styles.heading}>New thread</Text>
        <Pressable
          accessibilityRole="button"
          disabled={title.trim() === ""}
          onPress={open}
          hitSlop={10}
        >
          <Text style={[styles.open, title.trim() === "" && styles.off]}>Open</Text>
        </Pressable>
      </View>
      <TextInput
        style={styles.title}
        value={title}
        onChangeText={(next) => keep({ ...form, title: next })}
        placeholder="Title"
        placeholderTextColor={colors.muted}
        accessibilityLabel="Title"
        autoFocus
        returnKeyType="done"
        onSubmitEditing={open}
      />
      <View style={styles.kinds} accessibilityRole="radiogroup" accessibilityLabel="Kind">
        {KINDS.map((one) => (
          <Pressable
            key={one.kind}
            accessibilityRole="radio"
            // Its words alone: the symbol's own name (ladybug, sparkles) is not part of it.
            accessibilityLabel={one.label}
            accessibilityState={{ checked: one.kind === kind }}
            onPress={() => keep({ ...form, kind: one.kind })}
            style={[styles.kind, one.kind === kind && styles.kindOn]}
          >
            <KindMark
              kind={one.kind}
              color={one.kind === kind ? colors.text : colors.muted}
              size={13}
            />
            <Text style={[styles.kindText, one.kind === kind && styles.kindTextOn]}>
              {one.label}
            </Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        style={styles.details}
        value={details}
        onChangeText={(next) => keep({ ...form, text: next })}
        placeholder="Details (optional)"
        placeholderTextColor={colors.muted}
        accessibilityLabel="Details (optional)"
        multiline
      />
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.background, padding: 16, gap: 14 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  heading: { color: colors.text, fontSize: 17, fontWeight: "600" },
  cancel: { color: colors.muted, fontSize: 17 },
  open: { color: colors.accent, fontSize: 17, fontWeight: "600" },
  off: { opacity: 0.4 },
  title: {
    color: colors.text,
    fontSize: 17,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  kinds: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kind: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  kindOn: { backgroundColor: colors.border },
  kindText: { color: colors.muted, fontSize: 14 },
  kindTextOn: { color: colors.text, fontWeight: "600" },
  details: {
    minHeight: 140,
    color: colors.text,
    fontSize: 16,
    padding: 12,
    borderRadius: 10,
    backgroundColor: colors.surface,
    textAlignVertical: "top",
  },
});
