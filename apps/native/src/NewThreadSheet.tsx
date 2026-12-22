/**
 * New thread, as the omp app's form: a title, its kind (New by default: the chat sorts it), and details if wanted; it
 * opens in this chat's Workbench, and this chat is told.
 */
import type { AppClient } from "@omp-app/client";
import {
  type ThreadId,
  type WorkThreadKind,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { postOnce } from "../../ui/src/chat/sendOnce";
import { KINDS } from "../../ui/src/panels/workbench/words";
import { timedSend } from "../../ui/src/perf/sends";
import { colors } from "./theme";
import { KindMark } from "./threadMarks";

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export function NewThreadSheet({
  client,
  chatId,
  visible,
  onClose,
  onOpened,
}: {
  client: AppClient;
  chatId: ThreadId;
  visible: boolean;
  onClose: () => void;
  onOpened: (summary: WorkThreadSummary) => void;
}) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<WorkThreadKind>("new");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const open = () => {
    if (title.trim() === "" || busy) return;
    setBusy(true);
    setProblem(null);
    timedSend(
      client,
      "workbench thread",
      postOnce(client, (once) =>
        client.port(WorkThreadsPort).open({
          title: title.trim(),
          kind,
          text: details.trim(),
          to: { kind: "chat", threadId: chatId },
          ...once,
        }),
      ),
    )
      .then(
        (summary) => {
          setTitle("");
          setKind("new");
          setDetails("");
          onOpened(summary);
        },
        (failure: unknown) => setProblem(say(failure)),
      )
      .finally(() => setBusy(false));
  };
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.sheet}>
        <View style={styles.head}>
          <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
            <Text style={styles.cancel}>Cancel</Text>
          </Pressable>
          <Text style={styles.heading}>New thread</Text>
          <Pressable
            accessibilityRole="button"
            disabled={title.trim() === "" || busy}
            onPress={open}
            hitSlop={10}
          >
            <Text style={[styles.open, (title.trim() === "" || busy) && styles.off]}>
              {busy ? "Opening…" : "Open"}
            </Text>
          </Pressable>
        </View>
        <TextInput
          style={styles.title}
          value={title}
          onChangeText={setTitle}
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
              onPress={() => setKind(one.kind)}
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
          onChangeText={setDetails}
          placeholder="Details (optional)"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Details (optional)"
          multiline
        />
        {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      </View>
    </Modal>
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
  problem: { color: colors.danger, fontSize: 13 },
});
